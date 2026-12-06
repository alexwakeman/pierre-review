// THE TEAM POLICY, stored and read (docs/TEAM-POLICY.md; the format is shared `team-policy.ts`).
//
// ONE writer, `recordRepoTeamPolicy`, fed by the default-branch snapshot with what GitHub said:
//   • `undefined` — GitHub said nothing this time (the read failed or was skipped): change nothing.
//   • `null`      — GitHub said there is NO file on the default branch: delete the row.
//   • text        — parse it (strictly) and store the policy or the problems.
// ⚠ A row is cleared only on a POSITIVE statement from GitHub (CLAUDE.md § Conventions).
//
// ONE reader for enforcement, `effectiveRepoTeamPolicy`: the RESTRICTIONS every automation and AI run
// on that repo's PRs must obey, or null. Null when there is no file, when the file is invalid, OR when
// this copy has no licence key and no running evaluation (an organisation feature). Callers never
// read the table or the licence themselves.
//
// VERSION 2 (2026-12-06): a file may also ENABLE and SET things. Those come ONLY from the workspace's
// TEAM RULES repository (`workspace_policy_choices`) and only once THIS reader accepted that exact file
// (`team_policy_acceptances`, keyed by the file's sha256). `acceptedTeamRules` is the ONE reader of
// that; the writes happen at Accept (team-policy/apply.ts), and two keys are read at run time instead:
// `related_repos` (`acceptedRelatedRepos`, fed to `relatedRepoScope`) and a raised review effort
// (`teamEffortForPr`).
import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  normalizeTeamPolicy,
  parseTeamPolicy,
  policyAllowsAutomation,
  policyAllowsDependencySwitch,
  resolvePolicyClash,
  restrictiveTeamPolicy,
  TEAM_POLICY_MAX_BYTES,
  type PolicyClashSource,
  type TeamEffort,
  type TeamPolicy,
  type TeamPolicyDependencySwitch,
} from '@pierre-review/shared';
import { db, schema } from './client.js';
import { orgFeaturesUnlockedFor } from '../licence/status.js';
import type { GateSource } from './external-repos.js';

const { repoTeamPolicies } = schema;

/** What one snapshot learnt about a repo's policy file. */
export type PolicyFileObservation = { text: string | null; commitOid: string | null; unreadable?: string } | undefined;

/** The hash a reader accepts: sha256 of the file's exact text, hex. */
export function teamPolicyFileHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function recordRepoTeamPolicy(
  accountId: number,
  repoId: number,
  seen: PolicyFileObservation,
  nowMs = Date.now(),
): Promise<void> {
  if (seen === undefined) return;
  if (seen.text == null) {
    await db
      .delete(repoTeamPolicies)
      .where(and(eq(repoTeamPolicies.accountId, accountId), eq(repoTeamPolicies.repoId, repoId)))
      .execute();
    return;
  }
  const parsed =
    seen.unreadable != null
      ? { ok: false as const, errors: [seen.unreadable] }
      : Buffer.byteLength(seen.text, 'utf8') > TEAM_POLICY_MAX_BYTES
        ? {
            ok: false as const,
            errors: [`The file is larger than ${TEAM_POLICY_MAX_BYTES / 1024} KB.`],
          }
        : parseTeamPolicy(seen.text);
  const values = {
    policyJson: parsed.ok ? parsed.policy : null,
    fileHash: teamPolicyFileHash(seen.text),
    errorsJson: parsed.ok ? [] : parsed.errors,
    commitOid: seen.commitOid,
    readAt: new Date(nowMs),
  };
  await db
    .insert(repoTeamPolicies)
    .values({ accountId, repoId, ...values })
    .onConflictDoUpdate({
      target: [repoTeamPolicies.accountId, repoTeamPolicies.repoId],
      set: { ...values },
    })
    .execute();
}

export interface StoredRepoTeamPolicy {
  repoId: number;
  policy: TeamPolicy | null;
  errors: string[];
  commitOid: string | null;
  readAt: Date;
  fileHash: string | null;
}

/** The stored rows for these repos (no licence check: Settings shows them either way). */
export async function storedRepoTeamPolicies(accountId: number, repoIds: readonly number[]): Promise<Map<number, StoredRepoTeamPolicy>> {
  const out = new Map<number, StoredRepoTeamPolicy>();
  if (repoIds.length === 0) return out;
  const rows = await db
    .select()
    .from(repoTeamPolicies)
    .where(and(eq(repoTeamPolicies.accountId, accountId), inArray(repoTeamPolicies.repoId, [...repoIds])))
    .execute();
  for (const r of rows) {
    out.set(r.repoId, {
      repoId: r.repoId,
      policy: normalizeTeamPolicy(r.policyJson),
      errors: r.errorsJson ?? [],
      commitOid: r.commitOid,
      readAt: r.readAt,
      fileHash: r.fileHash ?? null,
    });
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Read through the caller's context like the automation gate (`GateSource`); a fake context (no
 *  database, or a schema without the table) reads "no policy", so mocked tests drive their path. */
function sourceOf(on: GateSource | undefined): { d: any; t: any } | null {
  if (on == null) return { d: db, t: schema };
  const t = on.schema as any;
  if (on.db == null || t?.repoTeamPolicies == null || t?.pullRequests == null) return null;
  return { d: on.db, t };
}

async function storedPolicyOf(src: { d: any; t: any }, accountId: number, repoId: number): Promise<TeamPolicy | null> {
  const rp = src.t.repoTeamPolicies;
  const rows = (await src.d
    .select({ policy: rp.policyJson })
    .from(rp)
    .where(and(eq(rp.accountId, accountId), eq(rp.repoId, repoId)))
    .limit(1)
    .execute()) as Array<{ policy: unknown }>;
  return normalizeTeamPolicy(rows[0]?.policy);
}

/**
 * THE RESTRICTIONS to obey for this repo's PRs (shared `restrictiveTeamPolicy`: switches set false, a
 * held approval, a trusted-bot list, an effort to lower to), or null (no file, an invalid file, or this
 * copy does not unlock organisation features). ⚠ Never an enabling value: those reach a workspace only
 * through Accept. Every enforcement point calls this or `effectivePrTeamPolicy`.
 */
export async function effectiveRepoTeamPolicy(
  accountId: number,
  repoId: number,
  on?: GateSource,
  nowMs = Date.now(),
): Promise<TeamPolicy | null> {
  const src = sourceOf(on);
  if (src == null) return null;
  const policy = await storedPolicyOf(src, accountId, repoId);
  if (policy == null) return null;
  return (await orgFeaturesUnlockedFor(accountId, nowMs)) ? restrictiveTeamPolicy(policy) : null;
}

/** The same, by PR id (scoped to the account: another account's PR, or an unknown one, reads null). */
export async function effectivePrTeamPolicy(
  accountId: number,
  prId: number,
  on?: GateSource,
  nowMs = Date.now(),
): Promise<TeamPolicy | null> {
  const src = sourceOf(on);
  if (src == null) return null;
  const pr = src.t.pullRequests;
  const rows = (await src.d
    .select({ repoId: pr.repoId })
    .from(pr)
    .where(and(eq(pr.id, prId), eq(pr.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{ repoId: number }>;
  const repoId = rows[0]?.repoId;
  return repoId == null ? null : effectiveRepoTeamPolicy(accountId, repoId, on, nowMs);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The auto lane's one question: does this PR's repo's policy leave auto review on? */
export async function policyAllowsAutoReview(on: GateSource | undefined, accountId: number, prId: number): Promise<boolean> {
  return policyAllowsAutomation(await effectivePrTeamPolicy(accountId, prId, on), 'auto_review');
}

/**
 * May DEPENDENCY AUTOMATION act on this PR (approve, merge, rebase, resolve conflicts, AI fix)?
 * False when the repo's policy switches it off (`"automation": {"dependencies": false}`), or names
 * trusted bots and the PR's author is not one of them. Asked by `beginDependencyAction` before any
 * claim or write. Core db (dependency automation reads it directly).
 */
export async function dependencyActionAllowedByPolicy(
  accountId: number,
  prId: number,
  // Which switch the action belongs to (version 2's `"dependencies": {"auto_merge": false}` …). Absent = any.
  action?: TeamPolicyDependencySwitch,
): Promise<boolean> {
  const policy = await effectivePrTeamPolicy(accountId, prId);
  if (policy == null) return true;
  if (!policyAllowsAutomation(policy, 'dependencies')) return false;
  if (action != null && !policyAllowsDependencySwitch(policy, action)) return false;
  const trusted = policy.dependencies.trustedBots;
  if (trusted == null) return true;
  const { pullRequests, users } = schema;
  const row = (
    await db
      .select({ login: users.githubLogin })
      .from(pullRequests)
      .innerJoin(users, eq(users.id, pullRequests.authorId))
      .where(and(eq(pullRequests.id, prId), eq(pullRequests.accountId, accountId)))
      .limit(1)
      .execute()
  )[0];
  return row != null && trusted.includes(row.login.toLowerCase());
}

// ── When repositories' policies differ: the workspace's choice ──────────────────────────────────

/** The repo whose rules this workspace adds when policies clash; null = the strictest rule alone. */
export async function workspaceClashChoice(accountId: number, workspaceId: number, on?: GateSource): Promise<number | null> {
  const src = sourceOf(on);
  const wpc = src?.t.workspacePolicyChoices;
  if (src == null || wpc == null) return null;
  const rows = (await src.d
    .select({ repoId: wpc.clashRepoId })
    .from(wpc)
    .where(and(eq(wpc.accountId, accountId), eq(wpc.workspaceId, workspaceId)))
    .limit(1)
    .execute()) as Array<{ repoId: number }>;
  return rows[0]?.repoId ?? null;
}

/**
 * Set (or clear, `repoId: null`) the workspace's choice. Refused (false) unless the workspace is the
 * account's and the repo is one of ITS members: a repo id arrives in a request body.
 */
export async function setWorkspaceClashChoice(
  accountId: number,
  workspaceId: number,
  repoId: number | null,
  nowMs = Date.now(),
): Promise<boolean> {
  const { workspaces, workspaceRepos, workspacePolicyChoices: wpc } = schema;
  const ws = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.accountId, accountId)))
    .limit(1)
    .execute();
  if (ws.length === 0) return false;
  if (repoId == null) {
    await db.delete(wpc).where(and(eq(wpc.accountId, accountId), eq(wpc.workspaceId, workspaceId))).execute();
    return true;
  }
  const member = await db
    .select({ repoId: workspaceRepos.repoId })
    .from(workspaceRepos)
    .where(and(eq(workspaceRepos.accountId, accountId), eq(workspaceRepos.workspaceId, workspaceId), eq(workspaceRepos.repoId, repoId)))
    .limit(1)
    .execute();
  if (member.length === 0) return false;
  await db
    .insert(wpc)
    .values({ accountId, workspaceId, clashRepoId: repoId, updatedAt: new Date(nowMs) })
    .onConflictDoUpdate({ target: [wpc.accountId, wpc.workspaceId], set: { clashRepoId: repoId, updatedAt: new Date(nowMs) } })
    .execute();
  return true;
}

/**
 * THE POLICY FOR WORK THAT SPANS REPOSITORIES (shared `resolvePolicyClash`): the involved repos'
 * policies when they agree; when they differ, the strictest rule from each plus the workspace's chosen
 * repo's rules (it can only tighten). Null policy without a licence key or evaluation.
 */
export async function effectiveMultiRepoTeamPolicy(
  accountId: number,
  workspaceId: number,
  repoIds: readonly number[],
  on?: GateSource,
  nowMs = Date.now(),
): Promise<{ policy: TeamPolicy | null; source: PolicyClashSource; chosenRepoId: number | null }> {
  const none = { policy: null, source: 'agreed' as const, chosenRepoId: null };
  const src = sourceOf(on);
  if (src == null || repoIds.length === 0) return none;
  const involved = await Promise.all(repoIds.map((id) => storedPolicyOf(src, accountId, id)));
  if (involved.every((p) => p == null)) return none;
  if (!(await orgFeaturesUnlockedFor(accountId, nowMs))) return none;
  const chosenRepoId = await workspaceClashChoice(accountId, workspaceId, on);
  const chosen = chosenRepoId == null ? null : await storedPolicyOf(src, accountId, chosenRepoId);
  const r = resolvePolicyClash(involved, chosen);
  return { ...r, chosenRepoId: r.source === 'chosen' ? chosenRepoId : null };
}

// ── Version 2: the team rules, accepted ─────────────────────────────────────────────────────────

/** Has this reader accepted this exact file of this repo? */
export async function teamPolicyAccepted(accountId: number, repoId: number, fileHash: string | null, on?: GateSource): Promise<boolean> {
  const src = sourceOf(on);
  const tpa = src?.t.teamPolicyAcceptances;
  if (src == null || tpa == null || fileHash == null) return false;
  const rows = (await src.d
    .select({ id: tpa.id })
    .from(tpa)
    .where(and(eq(tpa.accountId, accountId), eq(tpa.repoId, repoId), eq(tpa.fileHash, fileHash)))
    .limit(1)
    .execute()) as Array<{ id: number }>;
  return rows.length > 0;
}

/** Record that this reader accepted this exact file (idempotent). The caller proved the repo is a member. */
export async function recordTeamPolicyAcceptance(accountId: number, repoId: number, fileHash: string, nowMs = Date.now()): Promise<void> {
  const { teamPolicyAcceptances: tpa } = schema;
  await db
    .insert(tpa)
    .values({ accountId, repoId, fileHash, acceptedAt: new Date(nowMs) })
    .onConflictDoNothing({ target: [tpa.accountId, tpa.repoId, tpa.fileHash] })
    .execute();
}

/** One repo's stored policy WITH its file hash (null when none / invalid). */
async function storedPolicyWithHash(
  src: { d: any; t: any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  accountId: number,
  repoId: number,
): Promise<{ policy: TeamPolicy; fileHash: string | null } | null> {
  const rp = src.t.repoTeamPolicies;
  const rows = (await src.d
    .select({ policy: rp.policyJson, fileHash: rp.fileHash })
    .from(rp)
    .where(and(eq(rp.accountId, accountId), eq(rp.repoId, repoId)))
    .limit(1)
    .execute()) as Array<{ policy: unknown; fileHash: string | null }>;
  const policy = normalizeTeamPolicy(rows[0]?.policy);
  return policy == null ? null : { policy, fileHash: rows[0]?.fileHash ?? null };
}

/**
 * THE WORKSPACE'S ACCEPTED TEAM RULES: the team rules repository's policy, with its enabling values, when
 * (1) a team rules repository is chosen, (2) its file parsed, (3) this reader accepted that exact file and
 * (4) this copy unlocks organisation features. Otherwise null — nothing enabling applies. Never throws for
 * a fake context (reads null).
 */
export async function acceptedTeamRules(
  accountId: number,
  workspaceId: number,
  on?: GateSource,
  nowMs = Date.now(),
): Promise<{ repoId: number; policy: TeamPolicy } | null> {
  const src = sourceOf(on);
  if (src == null || src.t.teamPolicyAcceptances == null) return null;
  const repoId = await workspaceClashChoice(accountId, workspaceId, on);
  if (repoId == null) return null;
  const stored = await storedPolicyWithHash(src, accountId, repoId);
  if (stored == null || stored.policy.version < 2) return null;
  if (!(await teamPolicyAccepted(accountId, repoId, stored.fileHash, on))) return null;
  if (!(await orgFeaturesUnlockedFor(accountId, nowMs))) return null;
  return { repoId, policy: stored.policy };
}

/** The workspace holding this PR's repo (its home row), or null. */
async function workspaceOfPr(src: { d: any; t: any }, accountId: number, prId: number): Promise<{ workspaceId: number; repoId: number } | null> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { pullRequests: pr, workspaceRepos: wr } = src.t;
  if (wr == null) return null;
  const rows = (await src.d
    .select({ workspaceId: wr.workspaceId, repoId: pr.repoId })
    .from(pr)
    .innerJoin(wr, and(eq(wr.repoId, pr.repoId), eq(wr.accountId, accountId)))
    .where(and(eq(pr.id, prId), eq(pr.accountId, accountId)))
    .limit(1)
    .execute()) as Array<{ workspaceId: number; repoId: number }>;
  return rows[0] ?? null;
}

/**
 * THE REVIEW EFFORT the team policy sets for this PR's review (shared `teamEffortLevel`): `lowerTo` from
 * the PR's own repository's file (a restriction, at once), `raiseTo` from the workspace's ACCEPTED team
 * rules. Null when neither says anything. Never throws (a failed read is "nothing").
 */
export async function teamEffortForPr(accountId: number, prId: number, on?: GateSource): Promise<TeamEffort | null> {
  try {
    const src = sourceOf(on);
    if (src == null) return null;
    const own = await effectivePrTeamPolicy(accountId, prId, on);
    const ws = await workspaceOfPr(src, accountId, prId);
    const rules = ws == null ? null : await acceptedTeamRules(accountId, ws.workspaceId, on);
    const out: TeamEffort = {
      ...(own?.review.effort != null ? { lowerTo: own.review.effort } : {}),
      ...(rules?.policy.review.effort != null ? { raiseTo: rules.policy.review.effort } : {}),
    };
    return out.lowerTo == null && out.raiseTo == null ? null : out;
  } catch {
    return null;
  }
}

/**
 * The repositories the workspace's ACCEPTED team rules relate to `owner/name` (lower-cased "owner/repo"),
 * ADDED to the workspace's own relations by `relatedRepoScope`. [] when there are none. Never throws.
 */
export async function acceptedRelatedRepos(accountId: number, workspaceId: number, repoKey: string, on?: GateSource): Promise<string[]> {
  try {
    const rules = await acceptedTeamRules(accountId, workspaceId, on);
    return rules?.policy.relatedRepos[repoKey.toLowerCase()] ?? [];
  } catch {
    return [];
  }
}
