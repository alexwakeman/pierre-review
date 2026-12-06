// ---------------------------------------------------------------------------------------
// The armed-merge watcher — "merge when ready", Pierre-side.
//
// WHY NOT GitHub's own auto-merge: `enablePullRequestAutoMerge` 422s unless the merge
// requirements are ALREADY met (broken since 2026-03-25) and needs repo settings we can't
// assume are on. So arming records an intent in `auto_merge_requests` and this pass
// re-evaluates it on the scheduler tick.
//
// The rules, in order, per armed intent:
//   1. head moved            → state 'disarmed_head_moved', UNLESS the new head is provably the
//                              base-into-head merge this watcher itself asked for (see
//                              `isOurUpdateMerge`). Arming is consent to merge THE CODE THE
//                              USER SAW; a new push is new code they didn't.
//   2. past expiresAt        → 'expired'.
//   3. PR no longer open     → 'disarmed_blocked' (a human merged/closed it — deliberately NOT
//                              'merged', which means "the watcher merged it" and would raise a
//                              false "Limn merged this" toast).
//   4. retargeted base       → 'disarmed_blocked'. The head pin cannot see a retarget (PATCH
//                              pulls/{n} with a new `base` leaves head.sha alone), so merging
//                              would land the change in a branch nobody consented to.
//   5. behind + a strategy   → bring it current and wait a tick. The head is NOT re-pinned here
//                              (rule 1 does that once the move is proven ours).
//   6. blocked / conflicts   → KEEP WAITING, recording `lastReason`. A blocked PR unblocks on
//                              its own (checks finish, the review lands); that is the entire
//                              value of arming. Only the head-moved case disarms.
//   6a. checks FAILED        → BACK OFF (phase `checks_failed`, stored, so it survives a restart):
//                              still armed, but NO GitHub call is made for it again until the
//                              SYNCED CI on the same head is green (or GitHub's synced merge state
//                              says it can land). A new head goes the normal way (rule 1). Proof of
//                              failure is LIVE — a `fetchPrHeadCheckRollup` of FAILURE/ERROR, or a
//                              queue refusal naming a failing check — and it is paid for only when
//                              the synced CI already says red (or a slot yield could follow).
//                              ⚠ THE LOOP IT ENDS (2026-10-19, 7 dependency PRs on queue repos):
//                              a red PR was armed, its enqueue refused as "failing", the process-
//                              local wait mark parked it at "checks haven't finished", every
//                              restart re-sent the enqueue, and two GitHub calls a tick ran for
//                              72 hours. A backed-off intent never holds its repo's slot (the
//                              fold reads the stored phase). A POLICY intent does not expire
//                              while backed off — the setting is the consent — and gets a fresh
//                              window when its checks go green; a person's click still expires.
//   7. clean / unstable      → re-read the intent (the user may have hit Cancel mid-tick) and
//                              merge. ('unstable' = non-required checks red; GitHub merges it.)
//                              A POLICY intent (`armedByPolicy`, the dependency setting) is no
//                              different: only REQUIRED checks gate it, exactly like a click.
//   8. the LOCAL LANDING QUEUE → exactly ONE intent per (accountId, repoId) may run rules 5–7;
//                              the rest wait at phase 'queued_local'. See below.
//
// THE LOCAL LANDING QUEUE (rule 8, `db/merge-queue.ts`). Arming five bumps on one repo used to
// be BROKEN, not merely slow: all five freshened from trunk at once, #1 merged, THE TRUNK
// MOVED, and #2–#5 were out of date again with their one freshen already spent. VERIFIED
// against the pre-change code, and it failed two different ways depending on how GitHub words
// the block: a literal `mergeableState: 'behind'` re-freshened anyway (`blockedByBehind`
// bypasses the mark), so the batch churned N(N+1)/2 branch updates and CI runs, each racing the
// next merge; anything else that is really out of date (a repo reporting 'blocked' while
// `behindBy > 0`) went through `couldFreshen`, which the mark DOES gate — so those intents sat
// at their blocker until the 72-hour expiry, having updated once, against a trunk long gone. So:
//   • armed DIRECT-merge intents on one (accountId, repoId) form a FIFO ordered by `armedAt`
//     (id as the tiebreak — sqlite stores seconds, so one click-through ties) — click order;
//   • the head of that FIFO holds the SLOT and is the only one that may freshen, enqueue or
//     merge; everyone else records `queued_local` and its place;
//   • ⚠ RULES 1–4 STILL RUN FOR EVERY INTENT, slot or no slot. A queued intent whose PR was
//     closed, retargeted, force-pushed or expired must resolve NOW — parking it behind a
//     slot-holder for hours before anyone looks at it is exactly the failure this queue exists
//     to prevent, reintroduced one level up. That split is the crux of the whole design;
//   • ⚠ NEITHER MAY A WAITER'S OWN BLOCKER BE ERASED. The park writes the position, but it
//     writes it UNDER the truth: a waiter GitHub says is conflicting keeps `waiting_conflicts`
//     (an amber, stalled phase) with the position in its prose, because "waiting its turn — 2nd
//     of 2" over a PR that cannot land at all is a status that sends nobody to fix anything;
//   • HEAD-OF-LINE: a slot-holder the watcher CANNOT ITSELF UNBLOCK yields its slot to the next
//     in line (what a merge queue does by ejecting a failure). Two blockers qualify — a FAILED
//     required check (proven by a LIVE `fetchPrHeadCheckRollup`, never the synced CI column)
//     and a CONFLICT, which no amount of waiting will clear without the author. It stays ARMED
//     and keeps its FIFO place; when the block clears the mark goes and it takes the slot back.
//     A yield is only entered when there is somebody to yield TO (`slot.canYield`), and when
//     EVERY direct intent on a repo has yielded the first one keeps the slot rather than the
//     repo going dark with no holder at all;
//   • a LANDING clears the freshen mark of every other armed intent on that repo, because the
//     trunk they were freshened against just moved. Freshening is therefore once per TURN, not
//     once per lifetime — N branch updates and N CI runs for N PRs, in click order.
//
// ⚠ `viaMergeQueue` INTENTS ARE EXCLUDED FROM RULE 8 — BY THE LIVE QUEUE VERDICT, NEVER THE
// STORED FLAG. GitHub already serialises them; a second queue in front of it would halve
// throughput for nothing, so a genuinely queued intent behaves exactly as before,
// freshen-once-before-the-first-enqueue included. But an intent whose queue was DISABLED since
// arming falls back to the direct merge below, and a direct merger exempt from the direct FIFO
// is a repo landing two PRs in one tick. So the first tick that observes the queue gone parks
// the intent at `queued_local` and marks it (`queueDisabledIntents`); the next tick's fold gives
// it a real place in the FIFO and it lands from there.
//
// MERGE-QUEUE repos (`viaMergeQueue`, stamped at arm time, re-verified live each tick): the
// terminal action replaces rule 7's direct merge — GitHub refuses PUT .../merge on a
// queue-protected branch. Rules 1–5 apply unchanged (freshen BEFORE the first enqueue, never
// after — a branch update kicks the entry out of the queue), then: enqueue once required
// reviews are satisfied (head-pinned, CAS-guarded, `enqueuedAt` stamped); while queued, wait;
// queue-merged with OUR entry live → 'merged' (the toast is truthful); queued/dequeued/merged
// by anyone else → 'disarmed_blocked'. A queue disabled since arming falls back to the
// direct merge.
//
// Isolation: every intent is acted on with ITS OWN account's token (`getAccessToken`), and
// each account's work is wrapped in its own try/catch so one bad token can't abort the loop.
// The scan is bounded per tick so a big backlog is drained over several ticks rather than
// turning one tick into an unbounded burst of GitHub traffic.
// ---------------------------------------------------------------------------------------

import { openStackParentFor } from '../db/pr-stacks.js';
import type { FastifyBaseLogger } from 'fastify';
import { config } from '../config.js';
import { getAccessToken, getAccountUserId } from '../auth/account.js';
import {
  buildArmedRepoQueues,
  listArmedIntentOrder,
  type ArmedQueueMarks,
  type ArmedQueueSlot,
} from '../db/merge-queue.js';
import {
  getAutoMergeRequest,
  listArmedMergeRequestsForRunner,
  markPrMergedLocally,
  updateAutoMergeState,
  WRITE_PERMISSIONS,
  type ArmedMergeWork,
} from '../db/queries.js';
import {
  enqueuePullRequestOnQueue,
  isWaitableEnqueueRefusal,
  isFailingEnqueueRefusal,
  fetchCommitParents,
  fetchMergeQueueState,
  fetchPrHeadCheckRollup,
  fetchPrMergeSnapshot,
  isCommitContainedInRef,
  mergePullRequest,
  updatePullRequestBranch,
  type MergeQueueState,
  type PrMergeSnapshot,
} from '../github/mutations.js';
// The post-write cascade (docs/REALTIME-SYNC.md § Post-write settle): every write this runner makes
// is acknowledged by GitHub before GitHub has finished with it, and none of the aftermath bumps a
// PR's `updatedAt`. The settle ladder re-reads the PR; a landing re-reads the repo's other PRs.
import { asSyncLogger } from '../sync/resync-after-write.js';
import { recordDependencyMergeLanded } from './dependency-automation.js';
import { schedulePrSettle } from '../sync/pr-settle.js';
import { noteMergeLanded } from '../sync/unsettled-prs.js';
import { stampPrMergeQueueState } from '../db/pr-merge-queue-stamp.js';
import { AUTO_MERGE_TTL_MS } from './arm-intent.js';
import { limnOriginForPr, orReader } from '../db/limn-actions.js';
import { recordLimnPush, type WriteOrigin } from '../github/write-origin.js';
import { dependencyActionAllowedByPolicy } from '../db/team-policy.js';

/**
 * LIMN'S WORK IS BOT WORK (docs/CLAUDE-REVIEW.md § Limn's actions are bots): every write the watcher
 * makes — the merge, the enqueue, the branch update — is Limn's on the reader's behalf, even when the
 * reader armed it (their consent, Limn's landing). 'policy' when the Dependencies setting armed it.
 */
async function limnOriginForWork(work: ArmedMergeWork): Promise<WriteOrigin> {
  return orReader(
    await limnOriginForPr(work.accountId, work.prId, work.armedByPolicy ? 'policy' : 'auto', {
      source: { table: 'auto_merge_requests', id: work.id },
    }),
  );
}

// Cron for the watcher. NOT in `config` on purpose: it is not a deployment knob (the whole
// feature is "it lands within a couple of minutes of going green"), and a misconfigured value
// here would silently either hammer GitHub or make arming feel broken.
export const AUTO_MERGE_CRON = '*/2 * * * *';

// Bound one tick. Each intent costs 1–3 GitHub calls, so this is the ceiling on a tick's
// GitHub traffic; the scan is LEAST-RECENTLY-CHECKED first (see
// `listArmedMergeRequestsForRunner`), so a backlog bigger than this rotates instead of the
// same oldest rows being re-picked forever.
const MAX_INTENTS_PER_TICK = 25;

// Consecutive GitHub failures before an intent is given up on. Kept in memory (process-local):
// a restart resets the count, which errs towards retrying rather than towards a silently dead
// intent — the right way round for something the user is waiting on.
// Consecutive failures before an intent is given up on. RAISED from 3, which at a two-minute
// tick gave a GitHub outage about six minutes to kill something the user is waiting on — and
// six minutes is shorter than a CI run, a rate-limit pause or a routine deploy blip. Now that
// a "not yet" refusal is not a failure at all (see `isWaitableEnqueueRefusal`), the strikes
// count only genuinely unexpected errors, so the budget can afford to be patient.
export const MAX_CONSECUTIVE_FAILURES = 8;
const failureCounts = new Map<number, number>();

/** GitHub's multi-line error bodies read badly in a one-line card; take the sentence. */
function firstLine(message: string): string {
  const line = message
    .split('\n')
    .map((l) => l.replace(/^\s*-\s*/, '').trim())
    .filter((l) => l.length > 0 && !/^github:?$/i.test(l) && !/response errors:?$/i.test(l))
    .pop();
  return (line ?? message).slice(0, 200);
}

// Intents whose branch we asked GitHub to update from the base, keyed by intent id, holding the
// head SHA the update was issued AGAINST. GitHub's update-branch returns 202 ACCEPTED and does
// the merge asynchronously with no handle to poll, so the head move lands some time later — on
// a later tick.
//
// ⚠ THIS MAP IS NOW A CACHE, NOT THE RECORD. The record is `auto_merge_requests
// .update_issued_against_oid`, written in the same call that issues the update. It used to be
// process-local only, and the comment here called losing it on a restart "the safe direction" —
// which it is, in the sense that an unexplained head move disarms. But the move was not
// unexplained: WE caused it, and we simply forgot. Under `pnpm dev` that is every file save, and
// in cloud every deploy, so an intent armed on a behind-trunk PR could be killed by an unrelated
// code push. The map survives because it also carries the ISSUE TIME, which bounds how long the
// explanation stays good and is not worth a second column; when it is empty (a restart) the
// column still proves the SHA and the freshness test is skipped rather than failed.
interface PendingUpdate {
  fromSha: string;
  at: number;
}
const pendingUpdates = new Map<number, PendingUpdate>();

// Intents whose enqueue GitHub has REFUSED for an unfinished or failing required status check.
//
// ⚠ THE MARK EXISTS TO STOP RE-ASKING, NEVER TO STOP TRYING. The first attempt is always made:
// a repository whose merge queue runs the checks ITSELF accepts a `blocked` PR happily, and
// gating entry on "GitHub says blocked" without ever asking would deadlock those repos —
// blocked is precisely the state the queue is supposed to clear. So we ask, and only if GitHub
// says "not yet" do we stop asking, and only while its stated reason can still be true (see the
// `mergeableState` release below). Process-local: losing it on a restart costs one extra
// mutation, which is the harmless direction.
const awaitingChecksForEnqueue = new Set<number>();

// How long an issued update stays acceptable as the explanation for a head move. Past this the
// move is treated as a human push. GitHub finishes an update-branch in seconds; a generous
// window costs nothing and a stale one is exactly the hole we're closing.
const PENDING_UPDATE_TTL_MS = 15 * 60 * 1000;

// Intents already freshened once from the base at the user's request. `behindBy > 0` is true of
// almost every healthy PR (any trunk commit since the branch point), so freshening on it every
// tick would push a merge commit — and a CI run — every two minutes for the intent's whole
// 72-hour life. Once is what "update before merging" means.
//
// ⚠ ONCE PER TURN, NOT ONCE PER LIFETIME. This mark used to be cleared only by `forgetIntent`,
// i.e. only when the intent RESOLVED — which broke batch arming outright (the two failure modes
// are spelled out in the file header). ⚠ Note it gates only `couldFreshen`: a literal
// `mergeableState: 'behind'` freshens THROUGH the mark, which is why the once-per-lifetime bug
// stranded some repos and merely churned others. A landing now clears its repo-siblings' marks
// (`clearSiblingFreshenMarks`), which is what makes the mark mean "freshened against the CURRENT
// trunk" rather than "freshened, ever".
const freshenedIntents = new Set<number>();

// Slot-holders that stepped aside because their required checks FAILED (rule 8's head-of-line
// rule). Process-local exactly like the two maps above, and the same direction of failure: a
// restart forgets the yield, the intent takes its slot back, observes the failure again on its
// next tick and re-yields — one wasted tick, never a merge nobody asked for.
const yieldedForFailedChecks = new Set<number>();

// ⚠ THE SECOND YIELD, AND THE REGRESSION IT REPAIRS. An intent GitHub reports as CONFLICTING
// also steps aside. The rule is "release the slot on any blocker THE WATCHER CANNOT ITSELF
// CLEAR", and a conflict is the purest case of it: the fix is a push, by a human, that may never
// come. Holding the slot for one used to park every other armed PR on that repo until the
// 72-hour expiry — VERIFIED: arm a conflicting PR then a clean one and five consecutive ticks
// merged nothing, where the pre-queue runner landed the clean one immediately. The queue must
// never make a repo worse than no queue.
//
// It is its OWN set rather than a second member of the one above so the copy can still tell
// "checks failed" from "conflicts": they need different things from the author, and only the
// first is `ArmedMergeRequest.yieldedForFailedChecks`.
const yieldedForConflicts = new Set<number>();

// `viaMergeQueue` intents whose queue we have LIVE-verified as disabled since arming, so their
// landing verb is a direct merge. The fold puts them back in the direct FIFO (a direct merger
// exempt from the direct FIFO merged a second PR on the repo in the same tick); process-local,
// re-verified every tick, and cleared the moment the queue answers `enabled` again.
const queueDisabledIntents = new Set<number>();

// ⚠ A BACK-OFF ENTERED WHILE THE SYNCED ROW ALREADY READ GREEN. Two of rule 6a's three entries
// prove the failure LIVE without needing a red synced row (the enqueue refusal naming a failing
// check, the slot-holder's yield read), and CI finishing does not bump `updatedAt`, so the synced
// `ci_status` / merge state can lag the proof and still say green. Resuming on that stale green
// meant: resume, try (another enqueue), fail, back off, resume — a live call every second tick.
// So the synced signature seen AT BACK-OFF is remembered, and a resume needs the synced row to
// have CHANGED since — or, in case the sync never notices a re-run that ends where the stale row
// already was, `STALE_GREEN_RETRY_MS` to have passed, which bounds the cost at one attempt per
// window. Process-local: a restart forgets it, which costs one attempt, the harmless direction.
const backOffSeen = new Map<number, { signature: string; at: number }>();
const STALE_GREEN_RETRY_MS = 30 * 60 * 1000;

function syncedSignature(work: ArmedMergeWork): string {
  return `${work.syncedHeadSha ?? ''}|${work.syncedCiStatus ?? ''}|${work.syncedMergeState ?? ''}`;
}

/**
 * The live marks, for the fold and for the routes that decorate `ArmedMergeRequest`. Read-only
 * on purpose: the ONE writer is the tick below, which is the only place that has a live
 * observation of GitHub to write from.
 */
export function armedQueueMarks(): ArmedQueueMarks {
  return { yieldedForFailedChecks, yieldedForConflicts, queueDisabled: queueDisabledIntents };
}

function forgetIntent(id: number): void {
  failureCounts.delete(id);
  pendingUpdates.delete(id);
  freshenedIntents.delete(id);
  yieldedForFailedChecks.delete(id);
  yieldedForConflicts.delete(id);
  queueDisabledIntents.delete(id);
  awaitingChecksForEnqueue.delete(id);
  backOffSeen.delete(id);
}

/**
 * A PR on this repo just LANDED, so the trunk moved out from under every other armed intent on
 * it: whatever they were freshened against is stale, and the mark they earned for it has to go
 * or they can never update again (the landmine documented on `freshenedIntents`).
 *
 * Called from all three landing observations — our direct merge, our queue entry merging, and a
 * merge we merely OBSERVED (a human's, or the queue's, seen first by the sync). The trunk moved
 * in every one of them; who moved it is an attribution question, not a freshness one.
 */
function clearSiblingFreshenMarks(slot: ArmedQueueSlot | undefined): void {
  for (const siblingId of slot?.siblingIds ?? []) freshenedIntents.delete(siblingId);
}

/** 1 → "1st", 2 → "2nd", 11 → "11th". For the `queued_local` prose only. */
function ordinal(n: number): string {
  const teens = n % 100;
  if (teens >= 11 && teens <= 13) return `${n}th`;
  const last = n % 10;
  return `${n}${last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'}`;
}

// One tick at a time. A slow tick (a big backlog, a slow clone-based rebase) must not overlap
// the next one and double-attempt the same merge.
let running = false;

// The synced CI states that mean "the checks haven't finished". Used for exactly one thing:
// naming the phase behind GitHub's `mergeableState: 'blocked'`, which collapses "required
// checks still running" and "required reviews missing" into one word with nothing on the same
// payload to separate them. Reading the ALREADY-SYNCED status keeps that free — this path runs
// for every intent on every tick — and it never gates anything; GitHub is still the authority.
const CHECKS_PENDING = new Set(['pending', 'expected']);

// The synced CI states that make a live "did the checks fail?" read worth paying for. Advisory
// only, like CHECKS_PENDING: the BACK-OFF itself is entered on a LIVE answer, never on this.
const CHECKS_RED = new Set(['failure', 'error']);

// GitHub's "it would land now" merge states (db/triage.ts READY_MERGE_STATES, REST spelling).
const READY_STATES = new Set(['clean', 'has_hooks', 'unstable']);

/**
 * May a BACKED-OFF intent be tried again? Only on a green signal from the SYNCED row — the CI
 * rollup is green, or GitHub's own merge state says it can land (a red OPTIONAL check alone never
 * blocks, so 'unstable' counts). Pending is NOT green: a re-run that has not finished yet is still
 * nothing to try. Read off columns the sync keeps fresh, so a backed-off intent costs no GitHub
 * call per tick.
 */
function syncedGreen(work: ArmedMergeWork, now = Date.now()): boolean {
  const green = work.syncedCiStatus === 'success' || READY_STATES.has(work.syncedMergeState ?? '');
  if (!green) return false;
  // The green was already there when the live proof said FAILURE: it is the sync lagging, not CI
  // passing. Wait for the synced row to move (or the retry window to pass).
  const mark = backOffSeen.get(work.id);
  if (mark && mark.signature === syncedSignature(work) && now - mark.at < STALE_GREEN_RETRY_MS) {
    return false;
  }
  return true;
}

/** The back-off's prose. One sentence, so the card, the pane and the toast say the same thing. */
function backedOffReason(work: ArmedMergeWork, slot: ArmedQueueSlot | undefined): string {
  return slot?.canYield
    ? `checks failed — waiting for them to pass; letting the next armed PR on ${work.owner}/${work.name} through`
    : 'checks failed — waiting for them to pass';
}

/**
 * BACK OFF (rule 6a): the head's checks FAILED, proven live. Still armed; the stored phase is the
 * record, so a restart does not re-attempt (the old process-local mark is exactly what made every
 * restart re-send the enqueue). The in-memory yield mark is set too, so THIS process's fold agrees
 * before the next scan re-reads the phase.
 */
async function backOff(work: ArmedMergeWork, slot: ArmedQueueSlot | undefined): Promise<void> {
  yieldedForFailedChecks.add(work.id);
  awaitingChecksForEnqueue.delete(work.id);
  // Only the FIRST back-off of a wait stamps the time; the light path re-enters here every tick.
  const signature = syncedSignature(work);
  const prior = backOffSeen.get(work.id);
  if (prior?.signature !== signature) backOffSeen.set(work.id, { signature, at: Date.now() });
  await updateAutoMergeState(work.id, {
    lastReason: backedOffReason(work, slot),
    phase: 'checks_failed',
  });
}

/**
 * The live "did the checks FAIL?" read, paid for only when the synced CI already says red (or the
 * caller has its own reason, the head-of-line yield). Null / unreadable is UNPROVEN and never
 * backs off.
 */
async function checksFailedLive(
  work: ArmedMergeWork,
  token: string,
  alsoWhen = false,
): Promise<boolean> {
  if (!alsoWhen && !CHECKS_RED.has(work.syncedCiStatus ?? '')) return false;
  const rollup = await fetchPrHeadCheckRollup(token, work.owner, work.name, work.number);
  return rollup === 'FAILURE' || rollup === 'ERROR';
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * Terminal-state helper: resolve an intent and drop all of its process-local bookkeeping.
 *
 * `phase` is CLEARED here, always: it describes a live intent, and every terminal outcome is
 * already a `state` member. Leaving the last live phase behind would give a finished card two
 * sources of truth that disagree ('merging' under a 'disarmed_head_moved' row).
 */
async function resolve(
  id: number,
  state: 'merged' | 'disarmed_head_moved' | 'disarmed_blocked' | 'expired' | 'failed',
  reason: string | null,
): Promise<void> {
  forgetIntent(id);
  await updateAutoMergeState(id, { state, lastReason: reason, phase: null });
}

/**
 * Is this head move the base-into-head merge WE asked GitHub for, rather than a human push?
 *
 * Proof, all three parts required:
 *   • we issued an update for this intent, recently, against exactly the pinned head;
 *   • the new head is a TWO-parent commit whose FIRST parent is that pinned head (a human
 *     commit on top of the branch also has the old head as a parent, so the parent check alone
 *     proves nothing — the arity is what separates "merged into" from "pushed onto");
 *   • the SECOND parent is contained in the base branch, i.e. what got merged in really is the
 *     base and not some other branch the author merged themselves.
 *
 * Anything unproven (including a compare we couldn't run) is a NO: the whole point of the head
 * pin is that unexplained code never merges.
 */
async function isOurUpdateMerge(
  work: ArmedMergeWork,
  token: string,
  snap: PrMergeSnapshot,
  pinnedOid: string,
): Promise<boolean> {
  // ⚠ THE DURABLE COLUMN IS THE AUTHORITY; the in-memory mark only adds freshness. After a
  // restart the map is empty but the column still says which SHA we issued an update against,
  // and the three GitHub-side proofs below are what actually establish that this commit is ours
  // — the TTL is a cheap extra guard, not the evidence. Failing closed on a missing map entry is
  // what made a deploy mid-update look like a force-push.
  const issuedAgainst = work.updateIssuedAgainstOid;
  if (issuedAgainst == null || issuedAgainst !== pinnedOid) return false;
  const pending = pendingUpdates.get(work.id);
  if (pending != null && Date.now() - pending.at > PENDING_UPDATE_TTL_MS) return false;

  const parents = await fetchCommitParents(token, work.owner, work.name, snap.headSha);
  if (parents.length !== 2 || parents[0] !== pinnedOid) return false;
  const contained = await isCommitContainedInRef(
    token,
    work.owner,
    work.name,
    snap.baseRef,
    parents[1]!,
  );
  return contained === true;
}

/**
 * A POLICY intent (the dependency merge setting) LANDED: Pending → Dependencies' log says "Merged".
 * Called ONLY beside the three `state: 'merged'` writes — GitHub accepted the merge, or the queue
 * merged OUR entry — never on arming. Fire-and-forget, never throws.
 */
function noteDependencyLanding(work: ArmedMergeWork): void {
  if (!work.armedByPolicy) return;
  void recordDependencyMergeLanded(work.accountId, work.prId, work.expectedHeadOid);
}

/**
 * Write a live merge-queue observation onto the PR row (`pull_requests.in_merge_queue` +
 * `merge_queue_entry_state`) — the columns every screen reads, including the Pending board, which
 * may not fetch. Without this the runner's own enqueue stayed invisible to them until the next
 * walk, and the board kept offering a Merge trigger for a PR the queue was already landing.
 *
 * Only a POSITIVE answer reaches it (a non-null probe, an accepted enqueue). The helper raises
 * the SPA's change signal when the stored value moves, because the stamp itself would otherwise
 * silence the board's liveness sweep (it compares GitHub against this row).
 *
 * ⚠ NEVER FATAL. A failed stamp is a stale screen, not a reason to strike an intent the queue is
 * handling perfectly well — so it logs and the tick carries on.
 */
async function stampQueueObservation(
  work: ArmedMergeWork,
  inQueue: boolean,
  rawEntryState: string | null,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    await stampPrMergeQueueState(work.prId, work.accountId, inQueue, rawEntryState);
  } catch (err) {
    log.warn(
      { err, prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
      'auto-merge: could not record the merge-queue state on the PR row',
    );
  }
}

/**
 * Merge-queue intents, part 1: settle an intent whose PR is already through (or in, or thrown
 * out of) the queue. Returns true when the tick is done with this intent; false only when the
 * PR is simply not in the queue and we never put it there — the caller then walks the shared
 * conflicts/freshen gates and, once current, attempts the enqueue.
 *
 * Attribution rides `enqueuedAt`: a merge observed while OUR entry was live is the watcher's
 * own landing ('merged' — the toast fires); a queue entry a human created supersedes the
 * intent instead ('disarmed_blocked' — landing is already arranged, and 'merged' would claim
 * credit for it).
 */
async function settleQueuedIntent(
  work: ArmedMergeWork,
  queue: MergeQueueState,
  slot: ArmedQueueSlot | undefined,
  log: FastifyBaseLogger,
): Promise<boolean> {
  // The LIVE PR state, not the synced one: a fast queue can merge within a tick, and the
  // synced row lags until the next sync observes it.
  if (queue.prState === 'MERGED') {
    // Landed ⇒ the trunk moved, whoever's entry it was. See `clearSiblingFreshenMarks`.
    clearSiblingFreshenMarks(slot);
    if (work.enqueuedAt != null) {
      forgetIntent(work.id);
      // Stamp locally exactly like the direct-merge landing, so the SPA reflects it before
      // the next sync; attribution is corrected by the sync if the queue merged as another
      // actor.
      const viewerUserId = await getAccountUserId(work.accountId);
      await markPrMergedLocally(work.prId, work.accountId, viewerUserId);
      await updateAutoMergeState(work.id, { state: 'merged', lastReason: null, phase: null });
      noteDependencyLanding(work);
      log.info(
        { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
        'auto-merge landed via the merge queue',
      );
    } else {
      await resolve(work.id, 'disarmed_blocked', 'the PR was merged outside auto-merge');
    }
    // Either way the trunk moved: re-read the repo's other open PRs (~30s/~90s) and raise the
    // SPA change signal. Fire-and-forget, never throws.
    void noteMergeLanded(work.accountId, work.prId, asSyncLogger(log));
    return true;
  }
  if (queue.prState === 'CLOSED') {
    await resolve(work.id, 'disarmed_blocked', 'the PR was closed outside auto-merge');
    return true;
  }

  if (queue.inQueue) {
    if (work.enqueuedAt != null) {
      // The steady state: our entry is in the queue, the queue is doing its job.
      await updateAutoMergeState(work.id, {
        lastReason:
          queue.position != null
            ? `in the merge queue (position ${queue.position})`
            : 'in the merge queue',
        phase: 'queued',
      });
    } else {
      await resolve(
        work.id,
        'disarmed_blocked',
        'the PR was added to the merge queue outside auto-merge',
      );
    }
    return true;
  }

  // We enqueued it and it is no longer in the queue (and not merged): the queue rejected the
  // entry (UNMERGEABLE) or a human dequeued it. Re-enqueueing would fight that decision —
  // surface it and stand down instead.
  if (work.enqueuedAt != null) {
    await resolve(
      work.id,
      'disarmed_blocked',
      'the PR was removed from the merge queue — re-arm to queue it again',
    );
    return true;
  }

  return false;
}

/**
 * Merge-queue intents, part 2: the PR is current and not queued — add it to the queue once
 * branch protection will actually let it in.
 *
 * ⚠ CHECKS DO GATE ENTRY ON SOME REPOSITORIES, AND ASSUMING OTHERWISE KILLED REAL INTENTS.
 * This function used to wait on `reviewDecision` alone, on the belief that AWAITING_CHECKS is a
 * normal entry state and the queue runs the checks itself. That is true of a queue configured to
 * do so and FALSE of a branch whose protection requires the checks BEFORE entry — and on the
 * reporting account it was false: 3 of 21 armed intents died, two of them refused purely because
 * CI had not finished ("2 of 3 required status checks are in progress"). Six minutes after
 * arming, with the checks still running, the intent was terminally `failed`.
 *
 * So there are now TWO defences, and the second is the one that matters:
 *   • a cheap PRE-CHECK off the snapshot this tick already fetched (no extra GitHub call): when
 *     reviews are satisfied and GitHub still calls the PR `blocked`, the remaining blocker is
 *     the checks, so wait rather than spend a mutation finding out;
 *   • the REFUSAL CLASSIFIER (`isWaitableEnqueueRefusal`). The pre-check is an inference about a
 *     repository's configuration and will sometimes be wrong in both directions; the classifier
 *     reads what GitHub actually said. A refusal that names an unfinished or failing status
 *     check parks the intent at `awaiting_checks` and costs no strike, so a repo whose queue
 *     DOES accept early loses nothing and one whose queue refuses no longer dies.
 *
 * The enqueue itself carries the SAME consent anchor as the direct merge: the head pin rides
 * into the mutation (`expectedHeadOid`), so GitHub rejects it if the branch moved after our
 * snapshot.
 */
async function enqueueWhenReady(
  work: ArmedMergeWork,
  queue: MergeQueueState,
  token: string,
  pinnedOid: string,
  /** GitHub's `mergeable_state` from the snapshot this tick already fetched — no extra call. */
  mergeableState: string,
  slot: ArmedQueueSlot | undefined,
  log: FastifyBaseLogger,
): Promise<void> {
  // ⚠ RED CHECKS FIRST, BEFORE ANY MUTATION (rule 6a). Enqueueing a PR whose head is already red
  // only buys a "failing" refusal; worse, the refusal used to be waited out as if the checks were
  // still running. One live read, only when the synced CI already says red.
  if (mergeableState === 'blocked' && (await checksFailedLive(work, token))) {
    await backOff(work, slot);
    return;
  }

  if (queue.reviewDecision === 'REVIEW_REQUIRED' || queue.reviewDecision === 'CHANGES_REQUESTED') {
    await updateAutoMergeState(work.id, {
      lastReason:
        queue.reviewDecision === 'REVIEW_REQUIRED'
          ? 'waiting: required reviews aren’t in yet'
          : 'waiting: a reviewer requested changes',
      phase: 'awaiting_review',
    });
    return;
  }

  // ⚠ ONLY AFTER GITHUB HAS ALREADY SAID "not yet" ONCE. Re-asking every two minutes for the
  // ten-plus minutes a CI run takes is pure waste, but refusing to ask at all would deadlock a
  // repository whose queue runs the checks itself — for those, `blocked` is exactly the state
  // entering the queue resolves. The mark is set by the refusal below and released the moment
  // GitHub stops saying `blocked`, which is what finishing (or failing) the checks does.
  if (awaitingChecksForEnqueue.has(work.id)) {
    if (mergeableState === 'blocked') {
      await updateAutoMergeState(work.id, {
        lastReason: 'waiting: required checks haven’t finished — the merge queue won’t take it yet',
        phase: 'awaiting_checks',
      });
      return;
    }
    awaitingChecksForEnqueue.delete(work.id);
  }

  // COMPARE-AND-SET immediately before the enqueue, exactly like the direct merge: a Cancel
  // mid-tick DELETED the row, and enqueueing anyway would land a PR the user called off.
  const live = await getAutoMergeRequest(work.accountId, work.prId);
  if (
    !live ||
    live.state !== 'armed' ||
    live.expectedHeadOid !== pinnedOid ||
    live.mergeMethod !== work.mergeMethod
  ) {
    forgetIntent(work.id);
    log.info(
      { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
      'auto-merge: the intent changed while the tick was running; not enqueueing',
    );
    return;
  }

  // Stamped BEFORE the mutation for the same reason the direct merge stamps 'merging': the
  // enqueue can throw (or hang), and a row that reads 'awaiting_review' while we are in fact
  // enqueueing is a lie the user acts on. `lastReason` is deliberately left alone — this is the
  // machine field only, and the prose belongs to the outcome.
  await updateAutoMergeState(work.id, { phase: 'enqueuing' });
  let entry: Awaited<ReturnType<typeof enqueuePullRequestOnQueue>>;
  try {
    entry = await enqueuePullRequestOnQueue(token, work.prNodeId, pinnedOid, await limnOriginForWork(work));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // ⚠ "NOT YET" IS NOT A FAILURE, AND TREATING IT AS ONE IS WHAT KILLED THREE REAL INTENTS.
    // A refusal naming an unfinished or failing required status check is the exact condition
    // arming exists to wait out; letting it reach the caller's strike counter meant three
    // refusals — about six minutes at a two-minute tick — terminally failed an intent whose CI
    // was still running. Everything else still throws, so a genuine error is still a strike.
    if (!isWaitableEnqueueRefusal(message)) throw err;
    // ⚠ A FAILING check is not "not yet", it is "not until someone fixes it". Back off (rule 6a)
    // instead of parking on a process-local mark that a restart forgets and re-asks.
    if (isFailingEnqueueRefusal(message)) {
      log.info(
        { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number, message },
        'auto-merge: the merge queue refused entry — checks failed; backing off until they pass',
      );
      await backOff(work, slot);
      return;
    }
    awaitingChecksForEnqueue.add(work.id);
    await updateAutoMergeState(work.id, {
      lastReason: `waiting: the merge queue won’t take it yet — ${firstLine(message)}`,
      phase: 'awaiting_checks',
    });
    log.info(
      { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number, message },
      'auto-merge: the merge queue refused entry pending checks; staying armed',
    );
    return;
  }
  awaitingChecksForEnqueue.delete(work.id);
  // GitHub ACCEPTED the enqueue, so membership is true even when the mutation's nullable payload
  // gave no entry state (stored as "queued, state unknown", never "not queued").
  await stampQueueObservation(work, true, entry.state, log);
  await updateAutoMergeState(work.id, {
    enqueuedAt: new Date(),
    lastReason:
      entry.position != null
        ? `added to the merge queue (position ${entry.position})`
        : 'added to the merge queue',
    phase: 'queued',
  });
  log.info(
    { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
    'auto-merge: added the PR to the merge queue',
  );
  // Queue membership moves the card, and GitHub's own merge state for a queued PR settles
  // asynchronously — re-read it on the settle ladder. Fire-and-forget.
  schedulePrSettle(work.accountId, work.prId, asSyncLogger(log));
}

/**
 * Evaluate ONE armed intent. Returns nothing — every outcome is recorded on the row. Throws
 * only on an unexpected GitHub/network error, which the caller converts into a failure strike.
 *
 * `slot` is this intent's place in its repo's landing queue, derived ONCE at the top of the
 * tick (rule 8). Undefined only in the narrow race where the intent resolved between the two
 * scans, which reads as "unqueued" and therefore as "may proceed" — the compare-and-set before
 * the merge is what actually guards that, not this.
 */
async function processOne(
  work: ArmedMergeWork,
  token: string,
  slot: ArmedQueueSlot | undefined,
  log: FastifyBaseLogger,
): Promise<void> {
  const now = Date.now();

  // ---- Rule 6a, the back-off: decided off SYNCED columns, before any GitHub call ----------
  // `resumed` = it was backed off and the synced row now says green: try again (once — a second
  // failure backs it off again). `backedOff` = still waiting for green.
  const wasBackedOff = work.phase === 'checks_failed';
  const resumed = wasBackedOff && syncedGreen(work, now);
  const backedOff = wasBackedOff && !resumed;

  // ⚠ A POLICY intent does not expire while backed off: the setting is the consent, and a bump
  // whose CI was re-run green a week later should still land (its resume below renews the
  // window, so the tick that sees green is exempt too). A person's click keeps its window.
  if (work.expiresAt.getTime() <= now && !(wasBackedOff && work.armedByPolicy)) {
    await resolve(work.id, 'expired', 'the 72-hour window passed without the PR becoming mergeable');
    return;
  }

  // THE TEAM POLICY (docs/TEAM-POLICY.md): a POLICY intent (dependency automation armed it) is disarmed
  // when the repo's policy now switches dependency automation off or no longer trusts the PR's bot. A
  // person's click is theirs, and lands.
  if (work.armedByPolicy && !(await dependencyActionAllowedByPolicy(work.accountId, work.prId, 'auto_merge'))) {
    await resolve(work.id, 'disarmed_blocked', 'the repository’s team policy does not allow dependency automation here');
    return;
  }

  // A merge/close that happened outside Pierre (or was synced after arming). One carve-out:
  // a merge observed while OUR queue entry was live is the watcher's own landing (the queue
  // merges asynchronously, and the sync can observe it before the next tick does) — that is
  // 'merged', so the toast fires, not "outside auto-merge".
  if (work.prState !== 'open') {
    // A merged PR moved the trunk under this repo's other armed intents, whoever merged it.
    if (work.prState === 'merged') clearSiblingFreshenMarks(slot);
    if (work.prState === 'merged' && work.viaMergeQueue && work.enqueuedAt != null) {
      await resolve(work.id, 'merged', null);
      noteDependencyLanding(work);
      log.info(
        { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
        'auto-merge landed via the merge queue',
      );
      return;
    }
    await resolve(
      work.id,
      'disarmed_blocked',
      `the PR was ${work.prState} outside auto-merge`,
    );
    return;
  }

  // Permission is re-checked at LAND time, not just at arm time: access can be revoked
  // between the two, and the watcher must never act on a stale grant. This reads the synced
  // repo permission (refreshed every sync); GitHub itself is the final authority and would
  // reject the merge anyway.
  if (!WRITE_PERMISSIONS.has(work.viewerPermission ?? '')) {
    await resolve(
      work.id,
      'disarmed_blocked',
      'this account no longer has write access to the repository',
    );
    return;
  }

  // THE BACK-OFF'S WHOLE POINT: no GitHub call while nothing can have changed. Same synced head
  // as the pin and still not green ⇒ just stamp `lastCheckedAt` (keeps the scan's rotation fair)
  // and keep the truthful line. A synced head that differs — or that the sync has not read — goes
  // the live path below, so rule 1 still disarms a push promptly.
  if (backedOff && work.syncedHeadSha != null && work.syncedHeadSha === work.expectedHeadOid) {
    await updateAutoMergeState(work.id, {
      lastReason: backedOffReason(work, slot),
      phase: 'checks_failed',
    });
    return;
  }
  if (resumed) {
    // Green again: forget the wait marks so the next action is a real attempt, and give a POLICY
    // intent a fresh window from now (its old one may have lapsed while it waited).
    yieldedForFailedChecks.delete(work.id);
    awaitingChecksForEnqueue.delete(work.id);
    // A failure on this attempt must stamp a FRESH back-off, or the retry window never re-arms.
    backOffSeen.delete(work.id);
    if (work.armedByPolicy) {
      await updateAutoMergeState(work.id, { expiresAt: new Date(now + AUTO_MERGE_TTL_MS) });
    }
  }

  // ONE `GET /pulls/{n}` for both the head and the mergeability: they are non-overlapping
  // fields of the same payload, and this runs for every intent on every tick.
  const m = await fetchPrMergeSnapshot(token, work.owner, work.name, work.number);

  let pinnedOid = work.expectedHeadOid;
  if (m.headSha !== pinnedOid) {
    if (!(await isOurUpdateMerge(work, token, m, pinnedOid))) {
      await resolve(
        work.id,
        'disarmed_head_moved',
        `the branch moved (${short(pinnedOid)} → ${short(m.headSha)}) — re-arm to merge the new code`,
      );
      return;
    }
    // Our own update landed: re-pin to it (this is the ONLY sanctioned re-pin) and give the
    // new head a tick for its checks to be queued before reading mergeability again.
    pendingUpdates.delete(work.id);
    pinnedOid = m.headSha;
    // The merge commit GitHub made for OUR update is Limn's: its sha is known only now (the update's
    // reply carries none), so the ledger learns it here. Never throws.
    await recordLimnPush(await limnOriginForWork(work), [m.headSha]);
    await updateAutoMergeState(work.id, {
      expectedHeadOid: pinnedOid,
      // The update we were waiting for has landed and been adopted — the mark has done its job.
      // Left set, it would explain away the NEXT head move too, which is a human's push.
      updateIssuedAgainstOid: null,
      lastReason: `merged ${m.baseRef} in — waiting for checks`,
      phase: 'awaiting_checks',
    });
    return;
  }

  // The second consent anchor. A retarget (PATCH pulls/{n} with a new `base`) does NOT move
  // head.sha, so the pin above is blind to it — without this the watcher would happily land
  // the PR in a branch the user never chose. Consent is established by the base the SPA was
  // showing when they armed, i.e. the last SYNCED base ref; see the report on
  // `expected_base_ref`, which is the column that would make this exact.
  //
  // ⚠ THE PINNED REF WINS. `expectedBaseRef` is written at ARM time and is what the user
  // consented to; `syncedBaseRef` is a column the SYNC owns and may correct at any moment, so
  // comparing against it reported a retarget nobody performed. The fallback keeps intents armed
  // before the column existed behaving exactly as they did.
  const consentedBaseRef = work.expectedBaseRef ?? work.syncedBaseRef;
  if (consentedBaseRef == null) {
    await updateAutoMergeState(work.id, {
      lastReason:
        'waiting: can’t confirm which branch this PR targets — re-sync the repository, then re-arm',
      // No phase member describes this, and inventing the nearest one would put a wrong label
      // on a row the user has to act on. Null hands the card back to `lastReason`.
      phase: null,
    });
    return;
  }
  if (consentedBaseRef !== m.baseRef) {
    await resolve(
      work.id,
      'disarmed_blocked',
      `the PR was retargeted (${consentedBaseRef} → ${m.baseRef}) — re-arm to merge into the new base`,
    );
    return;
  }

  // STACKED (rule 4b, db/pr-stacks.ts): the base is another OPEN PR's head branch, so a merge now
  // would land this PR in that branch, not the trunk. Keep waiting, never merge: the arm route
  // refuses such a PR, so this is an intent armed before its base became an open PR's branch.
  // (When that PR merges, GitHub retargets this one and rule 4 above disarms it.)
  const stackParent = await openStackParentFor(work.accountId, work.prId, m.baseRef);
  if (stackParent != null) {
    await updateAutoMergeState(work.id, {
      lastReason: `waiting: lands after #${stackParent.number}, which is still open`,
      phase: null,
    });
    return;
  }

  // Still backed off, on the pinned head (rule 1 above proved it), but the light path could not
  // be taken because the sync has not caught up with the head. Nothing to try: keep waiting.
  if (backedOff) {
    await backOff(work, slot);
    return;
  }

  // ---- Rule 8: the local landing queue --------------------------------------------------
  //
  // EVERYTHING ABOVE ran for every intent on purpose — rules 1–4 resolve an intent that has
  // gone bad (expired, closed, retargeted, force-pushed), and a queued intent must resolve as
  // promptly as a working one. The ACTIONS below are the slot-holder's alone: freshening,
  // enqueueing and merging are the three things that must happen one PR at a time on a repo.
  //
  // Read the snapshot's own verdict FIRST, though, because two things every intent is entitled
  // to depend on it. ⚠ It is computed here rather than after the park for two reasons that are
  // both defects when it slides back down: a WAITER has to be able to report its own blocker
  // instead of only its place in line, and a waiter that cannot land has to drop out of the slot
  // running (and back into it) exactly like the slot-holder does. Nothing between here and the
  // gates below touches this intent's `freshenedIntents` mark, so reading `couldFreshen` early
  // is the same answer.
  const conflicts = m.mergeable === false || m.mergeableState === 'dirty';
  // GitHub's 'behind' merge state is the only thing that BLOCKS a merge — it appears when the
  // base requires strictly-up-to-date branches. `behindBy` comes from an independent
  // `GET /compare` and is > 0 for any branch whose trunk moved since the branch point, which
  // is most healthy PRs; treating it as a blocker parked every clean armed PR forever. It is
  // only a hint that the branch COULD be freshened, honoured once when the user asked for it.
  const blockedByBehind = m.mergeableState === 'behind';
  const couldFreshen =
    m.behindBy > 0 && work.updateStrategy !== 'none' && !freshenedIntents.has(work.id);
  const behind = blockedByBehind || couldFreshen;

  // A yielded intent stops yielding the moment GitHub stops blocking it — the snapshot we
  // already hold is the whole test, so noticing costs nothing extra, and the re-derivation at
  // the top of the next tick is what hands the slot back. (A fix delivered as a PUSH never
  // reaches here at all: it moves the head, disarms at rule 1, and `forgetIntent` drops every
  // mark.) ⚠ BOTH un-marks run for EVERY intent, slot or no slot — that is what makes the
  // recovery automatic; gating them on the slot would leave a repaired waiter permanently
  // skipped for a slot it was never asked to want. The writes below still report the tick's OWN
  // decision (`slot.yieldReason`), so phase and prose can never describe two states of the queue.
  if (m.mergeableState !== 'blocked') {
    yieldedForFailedChecks.delete(work.id);
  }
  if (!conflicts) yieldedForConflicts.delete(work.id);

  // ⚠ The stored `viaMergeQueue` flag is deliberately NOT consulted here. `buildArmedRepoQueues`
  // gives a LIVE queue intent `holdsSlot: true`, and it is the only thing that knows whether the
  // runner has since found that queue disabled — a stored-flag exemption let a queue-disabled
  // intent direct-merge alongside the repo's actual slot-holder, two merges in one tick.
  if (slot && !slot.holdsSlot) {
    const place = `${ordinal(slot.position ?? 0)} of ${slot.depth} armed on ${work.owner}/${work.name}`;
    if (conflicts) {
      // ⚠ THE POSITION MUST NOT ERASE THE BLOCKER. This row used to be overwritten with
      // {queued_local, "waiting its turn — 2nd of 2"}, which is true and useless: the PR cannot
      // land in ANY position until its author rebases, and `queued_local` is not one of the
      // banner's stalled phases, so a PR that needs a human read as ordinary progress. The
      // truthful phase wins and the place rides in the prose. Marked too, for the same reason
      // the slot-holder below is: a waiter that cannot land must not be a slot candidate either.
      yieldedForConflicts.add(work.id);
      await updateAutoMergeState(work.id, {
        lastReason: `waiting: conflicts with ${m.baseRef} — ${place}`,
        phase: 'waiting_conflicts',
      });
      return;
    }
    await updateAutoMergeState(work.id, {
      lastReason:
        slot.yieldReason === 'failed_checks' && !resumed
          ? `its required checks failed — letting the next armed PR on ${work.owner}/${work.name} through; still armed`
          : `waiting its turn — ${place}`,
      phase: 'queued_local',
    });
    return;
  }

  // ---- The merge-queue fork, part 1: where does the intent stand with the queue? --------
  // Queue intents fork BEFORE the freshen gates, because a PR already sitting in the queue
  // (or just merged by it) must never be freshened — a branch update moves the head, which
  // kicks the entry out of the queue. The state is re-read LIVE each tick (one GraphQL
  // point, paid only by queue intents): a queue disabled since arming makes the direct
  // merge below the right verb again, so `queue` drops back to null, nothing here runs — and
  // the intent takes a place in the local FIFO first, because that verb is the one rule 8
  // serialises.
  let queue: MergeQueueState | null = null;
  if (work.viaMergeQueue) {
    queue = await fetchMergeQueueState(token, work.owner, work.name, work.number);
    // A non-null probe is a statement about membership whatever the branch below does with it —
    // including a disabled queue (`inQueue: false`) and a PR the queue just landed.
    if (queue) await stampQueueObservation(work, queue.inQueue, queue.state, log);
    if (queue && queue.enabled) {
      // The queue answered for itself, so any earlier "it's gone" observation is stale.
      queueDisabledIntents.delete(work.id);
      if (await settleQueuedIntent(work, queue, slot, log)) return;
    } else {
      queue = null;
      // ⚠ THE FALLBACK JOINS THE LOCAL FIFO BEFORE IT MAY MERGE. This intent is exempt from
      // rule 8 *in this tick's fold* because the fold saw `viaMergeQueue: true` — and the
      // direct merge below is exactly the action rule 8 serialises. Falling straight through
      // merged a second PR on the repo alongside the actual slot-holder, in ONE tick: the
      // precise thrash the local queue exists to prevent. So the FIRST tick that observes the
      // queue gone only re-classifies the intent; the next fold reads the mark, gives it a real
      // place in line, and it lands from there (or waits its turn like everyone else).
      const firstObservation = !queueDisabledIntents.has(work.id);
      queueDisabledIntents.add(work.id);
      if (firstObservation) {
        await updateAutoMergeState(work.id, {
          lastReason: `the merge queue is no longer enabled on ${work.owner}/${work.name} — taking a place in the landing order`,
          phase: 'queued_local',
        });
        return;
      }
    }
  }

  if (conflicts) {
    // ⚠ RELEASE THE SLOT (rule 8's head-of-line rule, second blocker). Keep waiting — a conflict
    // is usually cleared by the author pushing a fix, which moves the head and disarms us on the
    // next tick with a clear reason — but do it OUT OF THE WAY. The watcher can never land this
    // PR itself, so holding the repo's slot for it buys nothing and costs everything: it parked
    // every other armed intent on the repo at `queued_local` until the 72-hour expiry. The
    // previous justification ("the author will push, rule 1 then frees the slot") assumed an
    // author action that may never come. Un-marked by the `!conflicts` rule above, on any tick
    // that observes GitHub no longer reporting the conflict.
    yieldedForConflicts.add(work.id);
    await updateAutoMergeState(work.id, {
      lastReason: slot?.canYield
        ? `waiting: conflicts with ${m.baseRef} — letting the next armed PR on ${work.owner}/${work.name} through`
        : `waiting: conflicts with ${m.baseRef}`,
      phase: 'waiting_conflicts',
    });
    return;
  }

  if (behind) {
    if (work.updateStrategy === 'none') {
      await updateAutoMergeState(work.id, {
        lastReason: `waiting: ${m.behindBy || 'some'} commit(s) behind ${m.baseRef}`,
        phase: 'waiting_behind',
      });
      return;
    }
    // Bring the branch current and let a LATER tick re-evaluate against fresh CI.
    // 'rebase' is the clone-based rebase; 'merge' is GitHub's native merge-in (the dependency
    // policy's choice — never a force-push onto a bot's branch).
    if (work.updateStrategy === 'rebase') {
      const { updatePrBranchFromTrunk } = await import('../coding/merge.js');
      // Stamped BEFORE the call, for the same reason 'merging' and 'enqueuing' are: the
      // clone-based rebase (clone, fetch, rebase, force-push) runs for tens of seconds while the
      // SPA re-reads this row every 8s, and this is the ONLY window in which "Rebasing onto the
      // base branch…" is true. `lastReason` is deliberately left alone — the machine field only.
      // A throw lands on the strike counter, which stamps 'retrying', so the phase can't stick.
      await updateAutoMergeState(work.id, { phase: 'updating_rebase' });
      const out = await updatePrBranchFromTrunk({
        accountId: work.accountId,
        owner: work.owner,
        name: work.name,
        prNumber: work.number,
        headRef: m.headRef,
        headSha: m.headSha,
        trunk: m.baseRef,
        strategy: 'rebase',
        origin: await limnOriginForWork(work),
      });
      // The rebase is SYNCHRONOUS and returns the sha it pushed, so re-pinning to that exact
      // value adopts nothing we didn't produce — unlike the native update below.
      // ⚠ And because it has already RETURNED, the phase moves off 'updating_rebase' in the same
      // write as the prose: nothing is in flight any more, only the new head's checks. Leaving
      // 'updating_rebase' here spun "Rebasing onto the base branch…" (a WORKING_PHASE) for the
      // rest of the cron interval over a row whose own `lastReason` said it was waiting for
      // checks — phase and prose contradicting each other is the one thing this column exists to
      // prevent. Same shape as the native update's re-pin above, whose prose is the twin of this.
      freshenedIntents.add(work.id);
      await updateAutoMergeState(work.id, {
        expectedHeadOid: out.headSha,
        // The clone-based rebase is SYNCHRONOUS and returned the SHA it pushed, so there is no
        // in-flight update to explain a later move. Cleared explicitly rather than left to a
        // previous value: a rebase can follow a native update that never landed.
        updateIssuedAgainstOid: null,
        lastReason: `rebased onto ${m.baseRef} — waiting for checks`,
        phase: 'awaiting_checks',
      });
      // The rebase force-pushed `out.headSha`: settle the PR row against exactly that commit so
      // the board stops offering "Update branch" on the old head. Fire-and-forget.
      schedulePrSettle(work.accountId, work.prId, asSyncLogger(log), { headSha: out.headSha });
      return;
    }
    const upd = await updatePullRequestBranch(
      token,
      work.owner,
      work.name,
      work.number,
      pinnedOid,
      await limnOriginForWork(work),
    );
    if (!upd.ok) {
      await updateAutoMergeState(work.id, {
        lastReason: `waiting: couldn’t update from ${m.baseRef} (${upd.message})`,
        // The update was refused, so the branch is still exactly where it was: behind.
        phase: 'waiting_behind',
      });
      return;
    }
    // 202 ACCEPTED. GitHub performs the base-into-head merge ASYNCHRONOUSLY and hands back no
    // handle to poll, so re-reading the head here and re-pinning to whatever we find would
    // adopt a human's concurrent push as consented-to code — the exact thing the pin exists to
    // prevent. Record what we asked for instead; a later tick re-pins only once the new head
    // is PROVEN to be our merge commit (`isOurUpdateMerge`).
    pendingUpdates.set(work.id, { fromSha: pinnedOid, at: Date.now() });
    freshenedIntents.add(work.id);
    await updateAutoMergeState(work.id, {
      // ⚠ THE SAME WRITE, DELIBERATELY. The mark and the prose describing it must land together
      // or a crash between two writes leaves a row that says "merging main in" with nothing
      // recording which SHA we said that about — and the next tick disarms it.
      updateIssuedAgainstOid: pinnedOid,
      lastReason: `merging ${m.baseRef} in — waiting for GitHub to finish the update`,
      phase: 'updating_merge',
    });
    // GitHub merges the base in asynchronously and returns no sha, so the only expectation is
    // "the head moved off the pinned one". Fire-and-forget.
    schedulePrSettle(work.accountId, work.prId, asSyncLogger(log), { headNot: pinnedOid });
    return;
  }

  // ---- The merge-queue fork, part 2: current, not queued yet — enqueue when ready. ------
  // Past the conflicts + freshen gates the queue intent's terminal action replaces the
  // direct merge entirely: GitHub refuses PUT .../merge on a queue-protected branch, and
  // the green light is different too — the queue runs the checks itself, so only the REVIEW
  // half of branch protection gates entry.
  if (queue) {
    await enqueueWhenReady(work, queue, token, pinnedOid, m.mergeableState, slot, log);
    return;
  }

  if (m.mergeableState === 'blocked') {
    // HEAD-OF-LINE (rule 8). A slot-holder whose checks have FAILED is not going to go green on
    // its own — it needs its author — and holding the slot for it would park the rest of the
    // repo's batch behind it for up to 72 hours. So it steps aside, exactly as a merge queue
    // ejects a failing entry: still armed, still 1st in the FIFO, and back in the slot the tick
    // after the block clears.
    //
    // ⚠ The decision is a LIVE read, never `syncedCiStatus` (which the phase line below is
    // welcome to use — it only LABELS a wait). Yielding is a decision to let somebody else's
    // code merge first, and re-ordering the user's clicks off a sync-interval-stale "failure"
    // that has since gone green is not a wait it can shrug off.
    //
    // It is paid for only when it can change something: the slot-holder, on a repo where
    // somebody is actually waiting behind it AND has not itself stepped aside. ⚠ That is
    // `slot.canYield`, not `depth > 1`: at depth 5 with the other four yielded there is nobody
    // to hand the slot to, so the read would buy a GitHub call per tick to re-enter a yield
    // whose own copy ("letting the next armed PR through") names a PR that does not exist.
    // `canYield` is false for a live `viaMergeQueue` intent too — it has no place in the local
    // FIFO, so it can't yield a slot to anyone.
    //
    // The rollup is every check, not just the REQUIRED ones — but a red NON-required check on
    // its own reads as 'unstable', not 'blocked', and we merge that. Reaching here with a
    // FAILURE means either a required check failed or a review is missing on top of a red one,
    // and both of those need a human, which is the whole test. Null (unreadable, no CI, a
    // partial response) is UNPROVEN and never yields.
    //
    // (Conflicts yield too, but far earlier — they never reach this branch, and they need no
    // extra read: `mergeable === false` is already in the snapshot every intent pays for.)
    //
    // ⚠ AND IT BACKS OFF (rule 6a), yielding or not. The read is now also paid when the SYNCED CI
    // says red, for every intent — once: a FAILURE parks the intent at `checks_failed`, which
    // costs no GitHub call per tick until the synced CI turns green. Before, a lone red intent
    // (nobody to yield to) re-read the snapshot every two minutes for 72 hours.
    if (await checksFailedLive(work, token, slot?.holdsSlot === true && slot.canYield)) {
      await backOff(work, slot);
      return;
    }
    await updateAutoMergeState(work.id, {
      lastReason: 'waiting: branch protection not satisfied (required reviews or checks)',
      // 'blocked' is GitHub's word for BOTH "the required checks are still running" and "the
      // required reviews are missing", and nothing else on that payload separates them. The
      // synced head CI status is the free tiebreak (no extra fetch on a per-intent-per-tick
      // path); anything short of it actively saying "still running" stays the honest generic.
      phase: CHECKS_PENDING.has(work.syncedCiStatus ?? '')
        ? 'awaiting_checks'
        : 'blocked_protection',
    });
    return;
  }

  // Anything that isn't clean / has_hooks / unstable is not a green light. 'unknown' in
  // particular means GitHub is still computing — waiting is the only safe reading.
  if (!['clean', 'has_hooks', 'unstable'].includes(m.mergeableState)) {
    await updateAutoMergeState(work.id, {
      lastReason: `waiting: merge state "${m.mergeableState}"`,
      // Deliberately unlabelled: this branch exists precisely because we do NOT know what the
      // state means. `lastReason` names it verbatim, which is all we can honestly say.
      phase: null,
    });
    return;
  }

  // COMPARE-AND-SET, immediately before the irreversible bit. Everything above acts on the
  // snapshot the scan took, which can be minutes old by now: a user who hit "Cancel auto-merge"
  // mid-tick DELETED this row, and merging anyway would leave the UI saying "cancelled" for a
  // PR that landed. Re-read and only proceed if the intent is still exactly what we evaluated.
  const live = await getAutoMergeRequest(work.accountId, work.prId);
  if (
    !live ||
    live.state !== 'armed' ||
    live.expectedHeadOid !== pinnedOid ||
    live.mergeMethod !== work.mergeMethod
  ) {
    forgetIntent(work.id);
    log.info(
      { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
      'auto-merge: the intent changed while the tick was running; not merging',
    );
    return;
  }

  // Stamped immediately before the irreversible call. On success `lastReason` is set to NULL
  // (the outcome is the state, not a blocker), so without this the row would say nothing at all
  // at the exact moment the user is watching hardest — and a merge that hangs or throws would
  // leave the last blocker on screen while we were in fact merging.
  await updateAutoMergeState(work.id, { phase: 'merging' });

  const out = await mergePullRequest(token, work.owner, work.name, work.number, {
    method: work.mergeMethod,
    expectedHeadSha: pinnedOid,
  }, await limnOriginForWork(work));
  if (out.ok) {
    forgetIntent(work.id);
    // ⚠ THE FRESHEN FIX (rule 8). We just moved the trunk, so every other armed intent on this
    // repo is behind by exactly the commit that landed — and the freshen mark each of them
    // earned against the OLD trunk is what would stop them ever updating again. Clearing the
    // siblings' marks here is what makes freshening once-per-TURN: with the one-slot rule, N
    // PRs cost N branch updates and N CI runs, in click order.
    clearSiblingFreshenMarks(slot);
    // Stamp locally exactly like the interactive merge route, so the SPA reflects the merge
    // before the next sync; then mark the intent merged (what the toast diffs on). The merge
    // is attributed to the ACCOUNT owner — it went out on their token, so GitHub will
    // attribute it to them too on the next sync.
    const viewerUserId = await getAccountUserId(work.accountId);
    await markPrMergedLocally(work.prId, work.accountId, viewerUserId);
    await updateAutoMergeState(work.id, { state: 'merged', lastReason: null, phase: null });
    noteDependencyLanding(work);
    log.info(
      { prId: work.prId, repo: `${work.owner}/${work.name}`, number: work.number },
      'auto-merge landed',
    );
    // The trunk moved: re-read the repo's other open PRs (~30s/~90s) and raise the SPA change
    // signal for the stamp above. Fire-and-forget, never throws.
    void noteMergeLanded(work.accountId, work.prId, asSyncLogger(log));
    return;
  }
  if (out.reason === 'head_moved') {
    await resolve(
      work.id,
      'disarmed_head_moved',
      'the branch moved just before the merge — re-arm to merge the new code',
    );
    return;
  }
  if (out.reason === 'method_disallowed') {
    await resolve(work.id, 'failed', `github: ${out.message}`);
    return;
  }
  // 'not_mergeable' / 'error': treat as transient and keep waiting, but count the strike.
  throw new Error(out.message);
}

/**
 * One watcher pass. Never throws — a failure on one intent is recorded on its row and the
 * loop continues, so a single bad tenant can't stop everyone else's merges.
 */
export async function runAutoMergeTick(log: FastifyBaseLogger): Promise<void> {
  if (running) return;
  running = true;
  try {
    // TWO scans, and they answer different questions. The bounded one is the tick's WORK —
    // capped at `MAX_INTENTS_PER_TICK`, least-recently-checked first, so it is the ceiling on
    // GitHub traffic. The unbounded one is the ORDER: a queue position is a fact about all of a
    // repo's armed intents, and it simply cannot be computed from a page that may hold three of
    // five. The second scan is five scalar columns and one join — no GitHub, no bodies.
    const [work, order] = await Promise.all([
      listArmedMergeRequestsForRunner(MAX_INTENTS_PER_TICK),
      listArmedIntentOrder(null),
    ]);
    if (work.length === 0) return;
    const queues = buildArmedRepoQueues(order, armedQueueMarks());

    // SLOT-HOLDERS FIRST, so a repo with more armed intents than one tick's budget still makes
    // progress on the one that can actually move. `sort` is stable in Node, so the
    // least-recently-checked order the scan established survives INSIDE each half — the
    // fairness rotation that keeps intent #26 from starving is untouched, and a slot-holder
    // that does fall outside the page is picked up by that same rotation on the next tick.
    const ranked = [...work].sort(
      (a, b) =>
        (queues.byIntentId.get(a.id)?.holdsSlot === false ? 1 : 0) -
        (queues.byIntentId.get(b.id)?.holdsSlot === false ? 1 : 0),
    );

    // Group by account so each tenant's token is fetched once and one bad token fails only
    // that tenant's intents.
    const byAccount = new Map<number, ArmedMergeWork[]>();
    for (const w of ranked) {
      const list = byAccount.get(w.accountId);
      if (list) list.push(w);
      else byAccount.set(w.accountId, [w]);
    }

    for (const [accountId, intents] of byAccount) {
      let token: string;
      try {
        token = await getAccessToken(accountId);
      } catch (err) {
        log.warn({ err, accountId }, 'auto-merge: no usable token for account; skipping');
        continue;
      }
      for (const intent of intents) {
        try {
          await processOne(intent, token, queues.byIntentId.get(intent.id), log);
          // ⚠ THE COUNTER IS "CONSECUTIVE" AND UNTIL NOW IT WAS NOT. It was cleared only by
          // `forgetIntent`, i.e. only when the intent reached a TERMINAL state — so three
          // unrelated transient errors spread over three days killed an intent that had
          // succeeded on every tick in between. The name said consecutive; the code counted
          // lifetime. A clean pass is exactly the evidence that the last error was transient.
          failureCounts.delete(intent.id);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const strikes = (failureCounts.get(intent.id) ?? 0) + 1;
          failureCounts.set(intent.id, strikes);
          if (strikes >= MAX_CONSECUTIVE_FAILURES) {
            // ⚠ `firstLine`, NOT the raw body. GitHub answers with a three-line envelope
            // ("Request failed due to following response errors:\n - …") and this string is
            // rendered verbatim on the PR pane and the Pending card. The sentence is the news;
            // the envelope is noise on a row that has one line to say it in.
            await resolve(intent.id, 'failed', `github: ${firstLine(message)}`).catch(() => {});
            log.warn(
              { err, prId: intent.prId, accountId },
              'auto-merge: giving up after repeated failures',
            );
          } else {
            await updateAutoMergeState(intent.id, {
              lastReason: `retrying after an error: ${firstLine(message)}`,
              phase: 'retrying',
            }).catch(() => {});
          }
        }
      }
    }
  } catch (err) {
    log.error({ err }, 'auto-merge tick failed');
  } finally {
    running = false;
  }
}
