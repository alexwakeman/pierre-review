// THE TEAM POLICY — A TEAM CONFIG (docs/TEAM-POLICY.md): a file a team commits to a repository's default
// branch, `.ensemble/policy.json`, read by every copy of Ensemble that syncs that repository.
//
// ⚠ TWO KINDS OF KEY (version 2; the "can only restrict" rule of version 1 was REMOVED 2026-12-06).
//   • RESTRICTIONS — `false` on an automation, `"ai": {"approve": false}`, a trusted-bot list, a review
//     effort below the reader's. They apply IMMEDIATELY to that repository's PRs, as in version 1.
//   • SETTINGS THAT ENABLE OR SET — `true` on an automation, dependency switches, related repositories, a
//     tracker (never a token), a higher review effort. They come ONLY from the workspace's TEAM RULES
//     repository (`workspace_policy_choices`) and apply on a copy only after THAT reader accepted that exact
//     file once in Settings, with each change listed in words (`teamPolicyChanges`). A changed file asks again.
//   Personal things are NOT in the format: sign-ins, credentials, the spend budget, which AI provider runs,
//   My Turn mutes and dismissals. The spend budget stays THE limit; nothing here can raise it.
// ⚠ STRICT. An unknown key, a wrong type or an unknown value makes the WHOLE file invalid, so a typo never
//   silently drops a rule. An invalid file is not applied, and the app says why. A newer version than this
//   copy knows is invalid with "update Ensemble".
// ⚠ AN ORGANISATION FEATURE. A copy applies a policy only while it holds a valid licence key or is in its
//   30-day evaluation (`orgFeaturesUnlocked`). Without one it applies nothing and SAYS SO.
//
// Pure: no I/O. The backend reads the file during sync; both sides read this module.

import type { AiEffort } from './ai-effort.js';
import { AI_EFFORTS } from './ai-effort.js';
import type { LicenceStatusResponse } from './licence.js';
import type { TrackerProvider } from './types.js';

/** Where the file lives, on the repository's default branch. */
export const TEAM_POLICY_PATH = '.ensemble/policy.json';

/** The newest format version this copy reads and writes. Version 1 is still read. */
export const TEAM_POLICY_VERSION = 2;

/** A file larger than this is refused unread (a policy is a few hundred bytes). */
export const TEAM_POLICY_MAX_BYTES = 16 * 1024;

/** Automations a policy may switch off (and, version 2, on). Version 1 knows the first six. */
export const TEAM_POLICY_AUTOMATIONS = ['auto_review', 'auto_post', 'auto_verdict', 'auto_fix', 'auto_push', 'auto_resolve', 'dependencies'] as const;
export type TeamPolicyAutomation = (typeof TEAM_POLICY_AUTOMATIONS)[number];
const V1_AUTOMATIONS: readonly TeamPolicyAutomation[] = ['auto_review', 'auto_post', 'auto_fix', 'auto_push', 'auto_resolve', 'dependencies'];

/** The dependency switches a version-2 file may set (Settings → Dependencies). */
export const TEAM_POLICY_DEPENDENCY_SWITCHES = ['auto_merge', 'auto_approve', 'resolve_conflicts', 'ai_fix'] as const;
export type TeamPolicyDependencySwitch = (typeof TEAM_POLICY_DEPENDENCY_SWITCHES)[number];

/** The trackers a file may name (never a token: each reader connects their own). */
export const TEAM_POLICY_TRACKERS: readonly TrackerProvider[] = ['jira', 'github', 'linear', 'notion'];

/** At most this many repositories in `related_repos`, and related to one repository. */
export const TEAM_POLICY_MAX_RELATED_KEYS = 50;
export const TEAM_POLICY_MAX_RELATED_PER_REPO = 8;

/** The parsed, validated policy. Every field is optional: absent = the reader's own setting stands. */
export interface TeamPolicy {
  version: 1 | 2;
  /** `false` switches that automation off for the repository's PRs. `true` (version 2) switches it on,
   *  from the team rules repository, once accepted. Version 1's `true` is dropped (it restricted nothing). */
  automation: Partial<Record<TeamPolicyAutomation, boolean>>;
  ai: {
    /** `false`: an AI review never approves a PR here; an approval is posted as a comment. */
    approve?: boolean;
  };
  // ⚠ NOT YET: allowed AI providers and a per-run spend cap (docs/TEAM-POLICY.md § Not yet).
  review: {
    /** The review effort for this repository's PRs. Lower than the reader's: applies at once. Higher:
     *  only from the team rules repository, once accepted. */
    effort?: AiEffort;
  };
  dependencies: {
    /** Only these bots' PRs may be approved, merged or fixed automatically (logins, e.g.
     *  `dependabot[bot]`). Narrows the reader's trusted list at once; from the team rules repository,
     *  once accepted, it also marks these bots trusted in the workspace. */
    trustedBots?: string[];
    /** Version 2: the dependency switches (`true` on, `false` off). */
    switches: Partial<Record<TeamPolicyDependencySwitch, boolean>>;
  };
  /** Version 2: `{ "owner/repo": ["owner/other", …] }`, lower-cased. Added to the reader's own relations
   *  (never replacing them), from the team rules repository, once accepted. */
  relatedRepos: Record<string, string[]>;
  /** Version 2: the workspace's tracker, without a token. */
  tracker: { kind: TrackerProvider; site: string | null; projectKeys: string[] } | null;
  /** Free text from the team: why these rules exist. Shown in Settings, never interpreted. */
  note?: string;
}

export type TeamPolicyParse = { ok: true; policy: TeamPolicy } | { ok: false; errors: string[] };

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{0,19}$/;
const SITE = /^https:\/\/[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?(\/[A-Za-z0-9._~%/-]{0,200})?$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkKeys(where: string, obj: Record<string, unknown>, allowed: readonly string[], errors: string[]): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) errors.push(`${where}: unknown key "${k}". Allowed: ${allowed.join(', ')}.`);
  }
}

/** An empty policy of the newest version. */
export function emptyTeamPolicy(version: 1 | 2 = 2): TeamPolicy {
  return { version, automation: {}, ai: {}, review: {}, dependencies: { switches: {} }, relatedRepos: {}, tracker: null };
}

/**
 * Parse and validate a policy file's text. Strict: any problem makes the whole file invalid, with
 * every problem listed (in plain English, for Settings). Reads version 1 and version 2. Pure.
 */
export function parseTeamPolicy(text: string): TeamPolicyParse {
  // Characters, not bytes: the shared package has no TextEncoder type, and the backend checks the
  // byte size before it calls this.
  if (text.length > TEAM_POLICY_MAX_BYTES) {
    return { ok: false, errors: [`The file is larger than ${TEAM_POLICY_MAX_BYTES / 1024} KB.`] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`The file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  const errors: string[] = [];
  if (!isObject(raw)) return { ok: false, errors: ['The file must hold one JSON object.'] };
  const version = raw.version;
  if (typeof version === 'number' && Number.isInteger(version) && version > TEAM_POLICY_VERSION) {
    return { ok: false, errors: [`"version" ${version} is newer than this copy of Ensemble reads. Update Ensemble.`] };
  }
  if (version !== 1 && version !== 2) return { ok: false, errors: [`"version" must be ${TEAM_POLICY_VERSION} (or 1).`] };
  const v2 = version === 2;
  checkKeys(
    'The file',
    raw,
    v2
      ? ['$schema', 'version', 'automation', 'ai', 'review', 'dependencies', 'related_repos', 'tracker', 'note']
      : ['$schema', 'version', 'automation', 'ai', 'dependencies', 'note'],
    errors,
  );
  const policy = emptyTeamPolicy(version);

  if (raw.automation !== undefined) {
    if (!isObject(raw.automation)) errors.push('"automation" must be an object.');
    else {
      const known = v2 ? TEAM_POLICY_AUTOMATIONS : V1_AUTOMATIONS;
      checkKeys('"automation"', raw.automation, known, errors);
      for (const k of known) {
        const v = raw.automation[k];
        if (v === undefined) continue;
        if (typeof v !== 'boolean') errors.push(`"automation.${k}" must be true or false.`);
        // ⚠ Version 1's `true` meant "no restriction": it never switches anything on.
        else if (v2 || v === false) policy.automation[k] = v;
      }
    }
  }

  if (raw.ai !== undefined) {
    if (!isObject(raw.ai)) errors.push('"ai" must be an object.');
    else {
      checkKeys('"ai"', raw.ai, ['approve'], errors);
      const { approve } = raw.ai;
      if (approve !== undefined) {
        if (typeof approve !== 'boolean') errors.push('"ai.approve" must be true or false.');
        else if (v2 || approve === false) policy.ai.approve = approve;
      }
    }
  }

  if (v2 && raw.review !== undefined) {
    if (!isObject(raw.review)) errors.push('"review" must be an object.');
    else {
      checkKeys('"review"', raw.review, ['effort'], errors);
      const e = raw.review.effort;
      if (e !== undefined) {
        if (typeof e !== 'string' || !(AI_EFFORTS as readonly string[]).includes(e)) errors.push(`"review.effort" must be one of ${AI_EFFORTS.join(', ')}.`);
        else policy.review.effort = e as AiEffort;
      }
    }
  }

  if (raw.dependencies !== undefined) {
    if (!isObject(raw.dependencies)) errors.push('"dependencies" must be an object.');
    else {
      checkKeys('"dependencies"', raw.dependencies, v2 ? ['trusted_bots', ...TEAM_POLICY_DEPENDENCY_SWITCHES] : ['trusted_bots'], errors);
      const bots = raw.dependencies.trusted_bots;
      if (bots !== undefined) {
        if (!Array.isArray(bots) || bots.some((b) => typeof b !== 'string' || !LOGIN.test(b))) {
          errors.push('"dependencies.trusted_bots" must be a list of GitHub logins, for example ["dependabot[bot]"].');
        } else policy.dependencies.trustedBots = [...new Set((bots as string[]).map((b) => b.toLowerCase()))];
      }
      if (v2) {
        for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) {
          const v = raw.dependencies[k];
          if (v === undefined) continue;
          if (typeof v !== 'boolean') errors.push(`"dependencies.${k}" must be true or false.`);
          else policy.dependencies.switches[k] = v;
        }
      }
    }
  }

  if (v2 && raw.related_repos !== undefined) {
    const rr = raw.related_repos;
    if (!isObject(rr)) errors.push('"related_repos" must be an object of "owner/repo": ["owner/repo", …].');
    else {
      const keys = Object.keys(rr);
      if (keys.length > TEAM_POLICY_MAX_RELATED_KEYS) errors.push(`"related_repos" may name at most ${TEAM_POLICY_MAX_RELATED_KEYS} repositories.`);
      for (const k of keys) {
        const list = rr[k];
        if (!REPO.test(k)) {
          errors.push(`"related_repos": "${k.slice(0, 120)}" is not a repository (owner/repo).`);
          continue;
        }
        if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !REPO.test(x))) {
          errors.push(`"related_repos.${k}" must be a list of repositories (owner/repo).`);
          continue;
        }
        const own = k.toLowerCase();
        const vals = [...new Set((list as string[]).map((x) => x.toLowerCase()))].filter((x) => x !== own);
        if (vals.length > TEAM_POLICY_MAX_RELATED_PER_REPO) {
          errors.push(`"related_repos.${k}" may list at most ${TEAM_POLICY_MAX_RELATED_PER_REPO} repositories.`);
          continue;
        }
        policy.relatedRepos[own] = [...new Set([...(policy.relatedRepos[own] ?? []), ...vals])].sort();
      }
    }
  }

  if (v2 && raw.tracker !== undefined) {
    const t = raw.tracker;
    if (!isObject(t)) errors.push('"tracker" must be an object.');
    else {
      checkKeys('"tracker"', t, ['kind', 'site', 'project_keys'], errors);
      const kind = t.kind;
      const site = t.site;
      const keys = t.project_keys;
      let ok = true;
      if (typeof kind !== 'string' || !(TEAM_POLICY_TRACKERS as readonly string[]).includes(kind)) {
        errors.push(`"tracker.kind" must be one of ${TEAM_POLICY_TRACKERS.join(', ')}.`);
        ok = false;
      }
      if (site !== undefined && (typeof site !== 'string' || !SITE.test(site))) {
        errors.push('"tracker.site" must be the tracker\'s https address, for example "https://acme.atlassian.net".');
        ok = false;
      }
      if (keys !== undefined && (!Array.isArray(keys) || keys.length > 30 || keys.some((k) => typeof k !== 'string' || !PROJECT_KEY.test(k)))) {
        errors.push('"tracker.project_keys" must be a list of project keys in capitals, for example ["ABC", "WEB"].');
        ok = false;
      }
      if (ok) {
        policy.tracker = {
          kind: kind as TrackerProvider,
          site: typeof site === 'string' ? site.replace(/\/+$/, '') : null,
          projectKeys: Array.isArray(keys) ? [...new Set(keys as string[])] : [],
        };
      }
    }
  }

  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string' || raw.note.length > 500) errors.push('"note" must be text of at most 500 characters.');
    else policy.note = raw.note;
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, policy };
}

/**
 * A stored policy (JSON from an older copy too) as this version's shape: fields a version-1 store never
 * had are filled with their empty values. Pure; never throws on a well-formed older object.
 */
export function normalizeTeamPolicy(p: unknown): TeamPolicy | null {
  if (!isObject(p)) return null;
  const base = emptyTeamPolicy(p.version === 1 ? 1 : 2);
  const deps = isObject(p.dependencies) ? p.dependencies : {};
  return {
    ...base,
    automation: isObject(p.automation) ? (p.automation as TeamPolicy['automation']) : {},
    ai: isObject(p.ai) ? (p.ai as TeamPolicy['ai']) : {},
    review: isObject(p.review) ? (p.review as TeamPolicy['review']) : {},
    dependencies: {
      ...(Array.isArray(deps.trustedBots) ? { trustedBots: deps.trustedBots as string[] } : {}),
      switches: isObject(deps.switches) ? (deps.switches as TeamPolicy['dependencies']['switches']) : {},
    },
    relatedRepos: isObject(p.relatedRepos) ? (p.relatedRepos as Record<string, string[]>) : {},
    tracker: isObject(p.tracker) ? (p.tracker as TeamPolicy['tracker']) : null,
    ...(typeof p.note === 'string' ? { note: p.note } : {}),
  };
}

// ── Reading a policy (both sides) ───────────────────────────────────────────────────────────────

/** Is this automation allowed by the policy? No policy, no rule, or `true` = allowed. */
export function policyAllowsAutomation(policy: TeamPolicy | null, automation: TeamPolicyAutomation): boolean {
  return policy?.automation[automation] !== false;
}

/** May an AI review approve here? */
export function policyAllowsAiApproval(policy: TeamPolicy | null): boolean {
  return policy?.ai.approve !== false;
}

/** May this dependency switch act here? (`automation.dependencies: false` switches every one off.) */
export function policyAllowsDependencySwitch(policy: TeamPolicy | null, s: TeamPolicyDependencySwitch): boolean {
  return policyAllowsAutomation(policy, 'dependencies') && policy?.dependencies.switches[s] !== false;
}

/** The reader's trusted dependency bots after the policy: the intersection, never more. */
export function policyTrustedBots(policy: TeamPolicy | null, readerTrusted: readonly string[]): string[] {
  const list = policy?.dependencies.trustedBots;
  if (list == null) return [...readerTrusted];
  return readerTrusted.filter((b) => list.includes(b.toLowerCase()));
}

/** The lower of two efforts (a restriction). */
export function lowerEffort(a: AiEffort, b: AiEffort): AiEffort {
  return AI_EFFORTS.indexOf(a) <= AI_EFFORTS.indexOf(b) ? a : b;
}

/** What the team policy says about one run's review effort (computed by the backend per PR). */
export interface TeamEffort {
  /** The PR's own repository's file names a level: a run ABOVE it is lowered to it (a restriction). */
  lowerTo?: AiEffort;
  /** The workspace's accepted team rules name a level: a run BELOW it is raised to it. */
  raiseTo?: AiEffort;
}

/**
 * THE REVIEW EFFORT after the team policy, for a run whose reader's level is `reader`: raised to
 * `raiseTo` when below it, then lowered to `lowerTo` when above it (a restriction always wins). Null
 * when it changes nothing. Pure.
 */
export function teamEffortLevel(reader: AiEffort, team: TeamEffort): AiEffort | null {
  let e = reader;
  if (team.raiseTo != null && AI_EFFORTS.indexOf(team.raiseTo) > AI_EFFORTS.indexOf(e)) e = team.raiseTo;
  if (team.lowerTo != null && AI_EFFORTS.indexOf(team.lowerTo) < AI_EFFORTS.indexOf(e)) e = team.lowerTo;
  return e === reader ? null : e;
}

/** Only the RESTRICTIONS of a policy (what applies without acceptance). Pure. */
export function restrictiveTeamPolicy(p: TeamPolicy): TeamPolicy {
  const out = emptyTeamPolicy(p.version);
  for (const k of TEAM_POLICY_AUTOMATIONS) if (p.automation[k] === false) out.automation[k] = false;
  if (p.ai.approve === false) out.ai.approve = false;
  // An effort is kept: `policyReviewEffort` only ever LOWERS with it unless the raise was accepted.
  if (p.review.effort != null) out.review.effort = p.review.effort;
  if (p.dependencies.trustedBots != null) out.dependencies.trustedBots = [...p.dependencies.trustedBots];
  for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) if (p.dependencies.switches[k] === false) out.dependencies.switches[k] = false;
  if (p.note != null) out.note = p.note;
  return out;
}

/** Does the policy carry anything beyond restrictions (something to accept)? */
export function hasEnablingKeys(p: TeamPolicy): boolean {
  if (p.version === 1) return false;
  return (
    TEAM_POLICY_AUTOMATIONS.some((k) => p.automation[k] === true) ||
    TEAM_POLICY_DEPENDENCY_SWITCHES.some((k) => p.dependencies.switches[k] === true) ||
    p.ai.approve === true ||
    Object.keys(p.relatedRepos).length > 0 ||
    p.tracker != null ||
    p.review.effort != null ||
    (p.dependencies.trustedBots?.length ?? 0) > 0
  );
}

/** The rules in plain English, for Settings (one line each). Empty for a policy with no rules. */
export function describeTeamPolicy(policy: TeamPolicy): string[] {
  const out: string[] = [];
  const OFF: Record<TeamPolicyAutomation, string> = {
    auto_review: 'Auto review is off.',
    auto_post: 'AI reviews are never posted automatically.',
    auto_verdict: 'An AI review never approves or asks for changes automatically.',
    auto_fix: 'Auto fix is off.',
    auto_push: 'Nothing is pushed automatically.',
    auto_resolve: 'Ensemble never resolves threads automatically.',
    dependencies: 'Dependency automation is off.',
  };
  const ON: Record<TeamPolicyAutomation, string> = {
    auto_review: 'Auto review is on.',
    auto_post: 'AI reviews are posted automatically.',
    auto_verdict: 'An auto-posted review may approve or ask for changes.',
    auto_fix: 'Auto fix is on.',
    auto_push: 'A clean auto fix is pushed automatically.',
    auto_resolve: 'Ensemble resolves its own threads when they are addressed.',
    dependencies: 'Dependency automation may run.',
  };
  for (const a of TEAM_POLICY_AUTOMATIONS) {
    if (policy.automation[a] === false) out.push(OFF[a]);
    else if (policy.automation[a] === true) out.push(ON[a]);
  }
  if (policy.ai.approve === false) out.push('An AI review never approves; an approval is posted as a comment.');
  if (policy.review.effort != null) out.push(`Review effort: ${policy.review.effort}.`);
  for (const s of TEAM_POLICY_DEPENDENCY_SWITCHES) {
    const v = policy.dependencies.switches[s];
    if (v != null) out.push(`${DEPENDENCY_WORDS[s]} ${v ? 'on' : 'off'}.`);
  }
  const bots = policy.dependencies.trustedBots;
  if (bots != null) {
    out.push(bots.length === 0 ? 'No bot is trusted for dependency automation.' : `Dependency automation trusts only ${bots.join(', ')}.`);
  }
  for (const [repo, list] of Object.entries(policy.relatedRepos)) out.push(`${repo} is related to ${list.join(', ')}.`);
  if (policy.tracker != null) {
    const t = policy.tracker;
    out.push(
      `Tracker: ${TRACKER_WORDS[t.kind]}${t.site ? ` at ${t.site}` : ''}${t.projectKeys.length > 0 ? `, projects ${t.projectKeys.join(', ')}` : ''}.`,
    );
  }
  return out;
}

const DEPENDENCY_WORDS: Record<TeamPolicyDependencySwitch, string> = {
  auto_merge: 'Merge dependency updates when checks pass:',
  auto_approve: 'Approve dependency updates:',
  resolve_conflicts: 'Resolve dependency conflicts:',
  ai_fix: 'Fix dependency PRs with AI:',
};
const TRACKER_WORDS: Record<TrackerProvider, string> = { jira: 'Jira', github: 'GitHub Issues', linear: 'Linear', notion: 'Notion' };

// ── The licence gate for organisation features ──────────────────────────────────────────────────

/**
 * Organisation features (the team policy first) work while this copy holds a VALID licence key,
 * or during its one 30-day evaluation. Team size does not matter: a small team asks for a free key.
 */
export function orgFeaturesUnlocked(status: Pick<LicenceStatusResponse, 'licence' | 'reminder'>, nowMs: number): boolean {
  if (status.licence?.ok === true) return true;
  const ends = status.reminder.evaluationEndsAt;
  return ends != null && Date.parse(ends) > nowMs;
}

// ── A workspace's shareable settings: export, the changes a file makes, apply ───────────────────

/**
 * THE SHAREABLE SETTINGS of one workspace, as a team config sees them (never a credential, the spend
 * budget, the AI provider or a My Turn mute). Read by the export and compared by `teamPolicyChanges`.
 */
export interface TeamConfigSnapshot {
  automation: Record<Exclude<TeamPolicyAutomation, 'dependencies'>, boolean>;
  dependencies: Record<TeamPolicyDependencySwitch, boolean> & { trustedBots: string[] };
  /** This machine's review effort (Settings → AI → Review), null = Default. */
  effort: AiEffort | null;
  tracker: { kind: TrackerProvider; site: string | null; projectKeys: string[] } | null;
  /** The workspace's relations, `owner/repo` lower-cased → sorted list. */
  relatedRepos: Record<string, string[]>;
}

/**
 * EXPORT: a valid version-2 policy from a workspace's shareable settings. A switch that is OFF is left
 * out (an export never forbids anything for others; write `false` by hand to forbid). Trusted bots go
 * in only while a dependency switch is on (a list is also a restriction). Deterministic key order. Pure.
 */
export function exportTeamPolicy(s: TeamConfigSnapshot, note?: string): string {
  const doc: Record<string, unknown> = { version: TEAM_POLICY_VERSION };
  const automation: Record<string, boolean> = {};
  for (const k of TEAM_POLICY_AUTOMATIONS) {
    if (k === 'dependencies') continue;
    if (s.automation[k]) automation[k] = true;
  }
  if (Object.keys(automation).length > 0) doc.automation = automation;
  if (s.effort != null) doc.review = { effort: s.effort };
  const deps: Record<string, unknown> = {};
  for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) if (s.dependencies[k]) deps[k] = true;
  if (Object.keys(deps).length > 0) {
    if (s.dependencies.trustedBots.length > 0) deps.trusted_bots = [...s.dependencies.trustedBots].map((b) => b.toLowerCase()).sort();
    doc.dependencies = deps;
  }
  const related = Object.keys(s.relatedRepos)
    .filter((k) => (s.relatedRepos[k] ?? []).length > 0)
    .sort();
  if (related.length > 0) doc.related_repos = Object.fromEntries(related.map((k) => [k, [...(s.relatedRepos[k] ?? [])].sort()]));
  if (s.tracker != null) {
    doc.tracker = {
      kind: s.tracker.kind,
      ...(s.tracker.site ? { site: s.tracker.site } : {}),
      ...(s.tracker.projectKeys.length > 0 ? { project_keys: [...s.tracker.projectKeys] } : {}),
    };
  }
  if (note) doc.note = note;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** One change a file would make to a workspace, in words (Settings lists them before Accept). */
export interface TeamPolicyChange {
  /** What it changes, for tests and keys: `automation.auto_post`, `tracker`, `related_repos.acme/api`… */
  key: string;
  words: string;
  /** Switches something on, adds or raises (needs the reader's acceptance); false = turns something off. */
  enabling: boolean;
}

const AUTOMATION_NAMES: Record<Exclude<TeamPolicyAutomation, 'dependencies'>, string> = {
  auto_review: 'Auto review',
  auto_post: 'Posting AI reviews automatically',
  auto_verdict: 'The auto verdict (approve or ask for changes)',
  auto_fix: 'Auto fix',
  auto_push: 'Pushing a clean auto fix automatically',
  auto_resolve: 'Resolving Ensemble threads when addressed',
};
const SWITCH_NAMES: Record<TeamPolicyDependencySwitch, string> = {
  auto_merge: 'Merging dependency updates when checks pass',
  auto_approve: 'Approving dependency updates',
  resolve_conflicts: 'Resolving dependency conflicts',
  ai_fix: 'Fixing dependency PRs with AI',
};

/**
 * WHAT A TEAM RULES FILE WOULD CHANGE in this workspace, in words, in a fixed order. Only keys the file
 * sets and that differ from the workspace's settings; empty = nothing to accept. `relatedHere` limits the
 * related-repository lines to repos of this workspace (null = all). Pure.
 */
export function teamPolicyChanges(p: TeamPolicy, s: TeamConfigSnapshot): TeamPolicyChange[] {
  if (p.version === 1) return [];
  const out: TeamPolicyChange[] = [];
  for (const k of TEAM_POLICY_AUTOMATIONS) {
    if (k === 'dependencies') continue;
    const v = p.automation[k];
    if (v == null || v === s.automation[k]) continue;
    out.push({ key: `automation.${k}`, words: `${AUTOMATION_NAMES[k]} turns ${v ? 'on' : 'off'}.`, enabling: v });
  }
  if (p.automation.dependencies === false) {
    for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) {
      if (s.dependencies[k]) out.push({ key: `dependencies.${k}`, words: `${SWITCH_NAMES[k]} turns off.`, enabling: false });
    }
  } else {
    for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) {
      const v = p.dependencies.switches[k];
      if (v == null || v === s.dependencies[k]) continue;
      out.push({ key: `dependencies.${k}`, words: `${SWITCH_NAMES[k]} turns ${v ? 'on' : 'off'}.`, enabling: v });
    }
  }
  const bots = p.dependencies.trustedBots;
  if (bots != null) {
    const have = new Set(s.dependencies.trustedBots.map((b) => b.toLowerCase()));
    const add = bots.filter((b) => !have.has(b));
    const drop = [...have].filter((b) => !bots.includes(b)).sort();
    if (add.length > 0) out.push({ key: 'dependencies.trusted_bots.add', words: `Trusted for dependency automation: ${add.join(', ')}.`, enabling: true });
    if (drop.length > 0) out.push({ key: 'dependencies.trusted_bots.drop', words: `No longer trusted for dependency automation: ${drop.join(', ')}.`, enabling: false });
  }
  if (p.review.effort != null && p.review.effort !== s.effort) {
    const raise = s.effort == null ? true : AI_EFFORTS.indexOf(p.review.effort) > AI_EFFORTS.indexOf(s.effort);
    out.push({ key: 'review.effort', words: `Reviews of this workspace's PRs run at ${p.review.effort} effort${s.effort == null ? '' : ` (yours is ${s.effort})`}.`, enabling: raise });
  }
  for (const repo of Object.keys(p.relatedRepos).sort()) {
    const have = new Set(s.relatedRepos[repo] ?? []);
    const add = (p.relatedRepos[repo] ?? []).filter((r) => !have.has(r));
    if (add.length > 0) out.push({ key: `related_repos.${repo}`, words: `Reviews of ${repo} also read ${add.join(', ')}.`, enabling: true });
  }
  if (p.tracker != null) {
    const t = p.tracker;
    const cur = s.tracker;
    const same =
      cur != null && cur.kind === t.kind && (t.site == null || cur.site === t.site) && (t.projectKeys.length === 0 || t.projectKeys.join(',') === cur.projectKeys.join(','));
    if (!same) {
      const siteMoves = t.site != null && cur?.site != null && cur.site !== t.site;
      out.push({
        key: 'tracker',
        words: `The tracker becomes ${TRACKER_WORDS[t.kind]}${t.site ? ` at ${t.site}` : ''}${t.projectKeys.length > 0 ? ` with projects ${t.projectKeys.join(', ')}` : ''}. Connect your own account there; the file holds no token.${siteMoves ? ' Your saved token for the old site is removed.' : ''}`,
        enabling: true,
      });
    }
  }
  return out;
}

/**
 * APPLY, as data: the workspace's settings once a file's changes are made (what the backend writes
 * through each setting's own writer). Related repositories are ADDED, never replaced. Pure; the export
 * round trip (`exportTeamPolicy(apply(parse(export(s))))`) is pinned by a test.
 */
export function applyTeamPolicyToSnapshot(p: TeamPolicy, s: TeamConfigSnapshot): TeamConfigSnapshot {
  if (p.version === 1) return s;
  const out: TeamConfigSnapshot = {
    automation: { ...s.automation },
    dependencies: { ...s.dependencies, trustedBots: [...s.dependencies.trustedBots] },
    effort: s.effort,
    tracker: s.tracker == null ? null : { ...s.tracker, projectKeys: [...s.tracker.projectKeys] },
    relatedRepos: Object.fromEntries(Object.entries(s.relatedRepos).map(([k, v]) => [k, [...v]])),
  };
  for (const k of TEAM_POLICY_AUTOMATIONS) {
    if (k === 'dependencies') continue;
    const v = p.automation[k];
    if (v != null) out.automation[k] = v;
  }
  for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) {
    if (p.automation.dependencies === false) out.dependencies[k] = false;
    else if (p.dependencies.switches[k] != null) out.dependencies[k] = p.dependencies.switches[k]!;
  }
  if (p.dependencies.trustedBots != null) out.dependencies.trustedBots = [...p.dependencies.trustedBots].sort();
  if (p.review.effort != null) out.effort = p.review.effort;
  for (const [repo, list] of Object.entries(p.relatedRepos)) out.relatedRepos[repo] = [...new Set([...(out.relatedRepos[repo] ?? []), ...list])].sort();
  if (p.tracker != null) {
    out.tracker = {
      kind: p.tracker.kind,
      site: p.tracker.site ?? (out.tracker?.kind === p.tracker.kind ? out.tracker.site : null),
      projectKeys: p.tracker.projectKeys.length > 0 ? [...p.tracker.projectKeys] : (out.tracker?.projectKeys ?? []),
    };
  }
  return out;
}

// ── The wire ────────────────────────────────────────────────────────────────────────────────────

/** A repository the team rules relate to one of this workspace's: whether this copy can read it. */
export interface TeamPolicyRelatedRepo {
  repo: string;
  /** in_workspace: synced here and read by reviews · other_workspace: synced, in another workspace ·
   *  not_synced: this copy does not sync it (reviews read it from GitHub while they run). */
  state: 'in_workspace' | 'other_workspace' | 'not_synced';
}

/** One repository's policy, as this copy sees it. */
export interface RepoTeamPolicy {
  repoId: number;
  repo: string;
  /** none: no file on the default branch · invalid: the file has problems · ok: parsed. */
  state: 'none' | 'invalid' | 'ok';
  policy: TeamPolicy | null;
  /** The rules in words (`describeTeamPolicy`), when ok. */
  rules: string[];
  errors: string[];
  /** The default-branch commit the file was read at, and when (ISO). Null before the first read. */
  commitOid: string | null;
  readAt: string | null;
  /** sha256 of the file's text (what Accept names), null before it was read by this version. */
  fileHash?: string | null;
  /** The file carries settings that enable or set something (version 2): it can be the team rules. */
  hasSettings?: boolean;
}

/** GET /api/team-policy?workspace=<id>. */
export interface TeamPolicyResponse {
  workspaceId: number;
  /** This copy applies policies (a valid key, or the evaluation). */
  applied: boolean;
  /** Why not, when not: no key or an invalid one, and the evaluation is not running. */
  notAppliedReason: 'no_licence' | null;
  repos: RepoTeamPolicy[];
  /**
   * THE TEAM RULES REPOSITORY (`workspace_policy_choices`): its file's settings may enable and set things in
   * this workspace (once accepted), and its restrictions join the strictest rule when repositories' rules
   * differ. `repoId` null = none chosen. `usable` is false when the chosen repo no longer has a valid policy
   * in this workspace.
   */
  clash: { repoId: number | null; repo: string | null; usable: boolean };
  /** The team rules file's state on THIS copy (absent when no team rules repository is chosen). */
  teamRules?: {
    repoId: number;
    fileHash: string | null;
    /** The reader accepted this exact file. */
    accepted: boolean;
    /** What accepting it would change here, in words ([] = nothing; the settings already match). */
    changes: TeamPolicyChange[];
    /** The repositories its `related_repos` names for this workspace's repos, and whether this copy has them. */
    related: Array<{ repo: string; related: TeamPolicyRelatedRepo[] }>;
  };
}

/** POST /api/team-policy/accept?workspace=<id>: make this repo the team rules and accept this exact file. */
export interface TeamPolicyAcceptBody {
  repoId: number;
  fileHash: string;
}

/** GET /api/team-policy/export?workspace=<id>. */
export interface TeamPolicyExportResponse {
  workspaceId: number;
  /** The file's text, ready to commit as `.ensemble/policy.json`. */
  json: string;
}

// ── When repositories' rules differ (a workspace's choice) ─────────────────────────────────────

/** Two policies set the same rules (the note is ignored). Null = no policy. */
export function sameTeamPolicyRules(a: TeamPolicy | null, b: TeamPolicy | null): boolean {
  const rules = (p: TeamPolicy | null) =>
    p == null
      ? 'none'
      : JSON.stringify({
          automation: TEAM_POLICY_AUTOMATIONS.map((k) => p.automation[k] ?? null),
          approve: p.ai.approve ?? null,
          effort: p.review?.effort ?? null,
          bots: p.dependencies.trustedBots == null ? null : [...p.dependencies.trustedBots].sort(),
          switches: TEAM_POLICY_DEPENDENCY_SWITCHES.map((k) => p.dependencies.switches?.[k] ?? null),
          related: Object.keys(p.relatedRepos ?? {})
            .sort()
            .map((k) => [k, p.relatedRepos[k]]),
          tracker: p.tracker ?? null,
        });
  return rules(a) === rules(b);
}

/**
 * The strictest combination of RESTRICTIONS: an automation or switch is off if ANY policy switches it off,
 * an AI approval is held if any forbids it, the trusted bots are the bots EVERY listing policy trusts, and
 * the effort is the lowest. Enabling values are dropped. Pure.
 */
export function strictestTeamPolicy(policies: readonly TeamPolicy[]): TeamPolicy {
  const out = emptyTeamPolicy(2);
  for (const p of policies) {
    for (const k of TEAM_POLICY_AUTOMATIONS) if (p.automation[k] === false) out.automation[k] = false;
    if (p.ai.approve === false) out.ai.approve = false;
    for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) if (p.dependencies.switches?.[k] === false) out.dependencies.switches[k] = false;
    const e = p.review?.effort;
    if (e != null) out.review.effort = out.review.effort == null ? e : lowerEffort(out.review.effort, e);
    const bots = p.dependencies.trustedBots;
    if (bots != null) {
      const prev = out.dependencies.trustedBots;
      out.dependencies.trustedBots = prev == null ? [...bots] : prev.filter((b) => bots.includes(b));
    }
  }
  return out;
}

/** Where a multi-repo action's policy came from (for the line that explains a refusal). */
export type PolicyClashSource =
  /** Every repository involved sets the same rules (or only one is involved). */
  | 'agreed'
  /** They differ and the workspace's team rules repository was added on top of the strictest rule. */
  | 'chosen'
  /** They differ and the workspace has no (usable) choice: the strictest rule from each. */
  | 'strictest';

/**
 * THE POLICY FOR WORK THAT SPANS REPOSITORIES (Implement story's push today). Each involved repo's
 * policy (null = none) is compared; when they agree that is the policy. When they differ:
 *   • RESTRICTIONS take the strictest from every involved repo AND the team rules repo;
 *   • ENABLING values (an automation switched on, a dependency switch on) come ONLY from the team rules
 *     repo (`chosen`), and only where no restriction switches the same thing off.
 * ⚠ A restriction always wins. Pure.
 */
export function resolvePolicyClash(
  involved: readonly (TeamPolicy | null)[],
  chosen: TeamPolicy | null,
): { policy: TeamPolicy | null; source: PolicyClashSource } {
  const first = involved[0] ?? null;
  if (involved.every((p) => sameTeamPolicyRules(p, first))) return { policy: first, source: 'agreed' };
  const set = involved.filter((p): p is TeamPolicy => p != null);
  if (chosen == null) return { policy: strictestTeamPolicy(set), source: 'strictest' };
  const out = strictestTeamPolicy([...set, chosen]);
  for (const k of TEAM_POLICY_AUTOMATIONS) if (chosen.automation[k] === true && out.automation[k] !== false) out.automation[k] = true;
  for (const k of TEAM_POLICY_DEPENDENCY_SWITCHES) {
    if (chosen.dependencies.switches?.[k] === true && out.dependencies.switches[k] !== false) out.dependencies.switches[k] = true;
  }
  return { policy: out, source: 'chosen' };
}

/** PUT /api/team-policy/clash?workspace=<id>. `repoId: null` = no team rules repository. */
export interface TeamPolicyClashChoiceBody {
  repoId: number | null;
}
