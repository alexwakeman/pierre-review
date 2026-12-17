// THE TEAM CONFIG (docs/TEAM-CONFIG.md): ONE JSON file, anywhere on GitHub, that defines a workspace —
// its name, its repositories and its settings. A reader pastes the file's GitHub link in Settings → Team
// config; Ensemble reads it with the reader's own `gh` login, shows what it will do, and on Apply creates
// (or tops up) that workspace.
//
// ⚠ STARTING SETTINGS, NEVER LOCKS. Applying writes each setting through its ONE writer, once. The reader
//   may change any of them afterwards; nothing re-applies silently. A later version of the file is
//   listed as CHANGES in words (`teamConfigChanges`, against the version last applied): a change that
//   switches something OFF applies at once (once per seen version), anything else waits for Accept.
// ⚠ REPOSITORIES ARE ONLY EVER ADDED. A repository the file drops stays in the workspace ("not in the
//   config"). A repository that lives in another workspace MOVES only when the reader ticks it.
// ⚠ NOT IN THE FORMAT: which AI runs (Claude or Codex, models, run profiles, the Claude + Codex pair),
//   sign-ins, tokens, the spend budget, My Turn mutes and dismissals. The review EFFORT is in it.
// ⚠ STRICT. An unknown key, a wrong type or an unknown value makes the WHOLE file invalid, with every
//   problem listed, so a typo never silently drops a setting. A newer version says "update Ensemble".
// ⚠ VERSION 1 (the old per-repository `.ensemble/policy.json`) is still READ from a link: its `false`
//   values become starting settings for the current workspace; it names no workspace and no repos.
// ⚠ AN ORGANISATION FEATURE: preview, apply, accept and the checks need a licence key or the 30-day
//   evaluation (`orgFeaturesUnlocked`). Settings already applied stay when it lapses.
//
// Pure: no I/O. The backend fetches the file; both sides read this module.

import type { AiEffort } from './ai-effort.js';
import { AI_EFFORTS } from './ai-effort.js';
import type { DependencyEcosystem, DependencyUpdateLevel } from './dependency-merge.js';
import { DEPENDENCY_ECOSYSTEMS, DEPENDENCY_UPDATE_LEVELS } from './dependency-merge.js';
import type { FlowActorView, FlowBudgetMeasure } from './flow-settings.js';
import { FLOW_BUDGET_MEASURES } from './flow-settings.js';
import { HOURLY_COST_MAX_USD } from './flow-trend.js';
import type { LicenceStatusResponse } from './licence.js';
import type {
  ApproveLeftovers,
  AutoApproveImpact,
  AutoFixInclude,
  AutoPostKinds,
  AutoPostScope,
  CostModel,
  IssueMatchScope,
  ReviewerRole,
  SprintComparisonMode,
  TrackerProvider,
} from './types.js';
import { REVIEWER_ROLES } from './types.js';

/** The newest format version. Version 1 is still read. */
export const TEAM_CONFIG_VERSION = 2;
/** A larger file is refused unread. */
export const TEAM_CONFIG_MAX_BYTES = 64 * 1024;
export const TEAM_CONFIG_MAX_REPOS = 100;
export const TEAM_CONFIG_MAX_BOTS = 100;
export const TEAM_CONFIG_MAX_HOSTS = 50;
export const TEAM_CONFIG_MAX_DOC_URLS = 50;
export const TEAM_CONFIG_MAX_RELATED_KEYS = 50;
export const TEAM_CONFIG_MAX_RELATED_PER_REPO = 8;
/** How often a branch link is checked for a new version when its repository is not synced here. */
export const TEAM_CONFIG_CHECK_MINUTES = 15;

export const TEAM_CONFIG_TRACKERS: readonly TrackerProvider[] = ['jira', 'github', 'linear', 'notion'];

/** File key → the app's key, for the three switch groups. */
export const TEAM_CONFIG_POST_KINDS: Record<string, keyof AutoPostKinds> = {
  blockers: 'blockers',
  warnings: 'warnings',
  nits: 'nits',
  questions: 'questions',
  ci_failures: 'ciFailures',
  story_gaps: 'storyGaps',
  sonar: 'sonar',
  not_asked_for: 'notAskedFor',
};
export const TEAM_CONFIG_FIX_INCLUDE: Record<string, keyof AutoFixInclude> = {
  conflicts: 'conflicts',
  findings: 'findings',
  earlier_findings: 'earlierFindings',
  judged_threads: 'judgedThreads',
  untouched_threads: 'untouchedThreads',
  ci_failures: 'ciFailures',
  sonar: 'sonar',
  style_bots: 'styleBots',
};
export const TEAM_CONFIG_BUDGETS: Record<string, FlowBudgetMeasure> = {
  first_look: 'firstLook',
  reply: 'reply',
  land: 'land',
  lead: 'lead',
};
const IMPACTS: readonly (keyof AutoApproveImpact)[] = ['high', 'medium', 'low'];
const LEFTOVERS: readonly ApproveLeftovers[] = ['none', 'nits', 'nits_questions'];
const SCOPES: readonly AutoPostScope[] = ['mine', 'all'];
const COMPARISONS: readonly SprintComparisonMode[] = ['rolling_7', 'rolling_14', 'sprint'];
const VIEWS: readonly FlowActorView[] = ['people', 'people_bots'];
const MATCH_SCOPES: readonly IssueMatchScope[] = ['title', 'title_branch'];
const COST_MODELS: readonly CostModel[] = ['flat', 'per_seat'];

export type TeamConfigRepoMode = 'watched' | 'external';

export interface TeamConfigBot {
  automated?: boolean;
  role?: ReviewerRole;
  /** The vendor kind (`coderabbit`, …), or null for none. Checked by the backend against the role. */
  kind?: string | null;
  label?: string | null;
  monthly_usd?: number | null;
  cost_model?: CostModel;
}

/**
 * THE PARSED CONFIG — the file's own words (snake_case), normalised: `workspace.repos` and `bots` are
 * keyed maps (lower-cased), every list de-duplicated. Every field optional: absent = not set by the file.
 */
export interface TeamConfig {
  version: 1 | 2;
  workspace?: { name?: string; repos?: Record<string, TeamConfigRepoMode> };
  auto_review?: { enabled?: boolean; auto_fix?: boolean; diagrams?: boolean; story_checks_all_repos?: boolean };
  auto_post?: {
    enabled?: boolean;
    scope?: AutoPostScope;
    kinds?: Record<string, boolean>;
    auto_verdict?: boolean;
    resolve_own_threads?: boolean;
    approve_impact?: Partial<Record<keyof AutoApproveImpact, boolean>>;
    approve_leftovers?: ApproveLeftovers;
  };
  auto_fix?: { include?: Record<string, boolean>; auto_push?: boolean };
  review?: { effort?: AiEffort };
  dependencies?: {
    auto_merge?: boolean;
    auto_approve?: boolean;
    resolve_conflicts?: boolean;
    ai_fix?: boolean;
    max_level?: DependencyUpdateLevel;
    security_only?: boolean;
    /** null = every ecosystem. */
    ecosystems?: DependencyEcosystem[] | null;
    trusted_bots?: string[];
  };
  tracker?: { kind?: TrackerProvider; site?: string | null; project_keys?: string[]; match_scope?: IssueMatchScope };
  related_repos?: Record<string, string[]>;
  reporting?: {
    working_hours?: { time_zone?: string; days?: number[]; start?: string; end?: string };
    wait_budgets?: Record<string, { good?: number; ok?: number }>;
    sprint?: { cadence_days?: number | null; start_date?: string | null };
    comparison?: SprintComparisonMode;
    hourly_cost_usd?: number | null;
    chronology?: FlowActorView;
  };
  sandbox?: { allowed_hosts?: string[] };
  reference_docs?: { in_review?: boolean; urls?: string[] };
  bots?: Record<string, TeamConfigBot>;
  note?: string;
}

export type TeamConfigParse = { ok: true; config: TeamConfig } | { ok: false; errors: string[] };

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{0,19}$/;
const SITE = /^https:\/\/[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?(\/[A-Za-z0-9._~%/-]{0,200})?$/;
const HOST = /^(\*\.)?[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+(:[0-9]{1,5})?$/;
const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** What older exports wrote for the sprint anchor: UTC midnight as `Date#toISOString` gives it. */
const SPRINT_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/;
const KIND = /^[a-z][a-z0-9_]{0,40}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads one object's keys strictly; every problem goes to `errors`. */
class Reader {
  constructor(readonly errors: string[]) {}
  obj(where: string, v: unknown, allowed: readonly string[]): Record<string, unknown> | null {
    if (v === undefined) return null;
    if (!isObject(v)) {
      this.errors.push(`"${where}" must be an object.`);
      return null;
    }
    for (const k of Object.keys(v)) {
      if (!allowed.includes(k)) this.errors.push(`"${where}": unknown key "${k.slice(0, 60)}". Allowed: ${allowed.join(', ')}.`);
    }
    return v;
  }
  bool(where: string, v: unknown): boolean | undefined {
    if (v === undefined) return undefined;
    if (typeof v !== 'boolean') {
      this.errors.push(`"${where}" must be true or false.`);
      return undefined;
    }
    return v;
  }
  oneOf<T extends string>(where: string, v: unknown, list: readonly T[]): T | undefined {
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) {
      this.errors.push(`"${where}" must be one of ${list.join(', ')}.`);
      return undefined;
    }
    return v as T;
  }
  switches(where: string, v: unknown, keys: readonly string[]): Record<string, boolean> | undefined {
    const o = this.obj(where, v, keys);
    if (o == null) return undefined;
    const out: Record<string, boolean> = {};
    for (const k of keys) {
      const b = this.bool(`${where}.${k}`, o[k]);
      if (b !== undefined) out[k] = b;
    }
    return out;
  }
  number(where: string, v: unknown, min: number, max: number, integer = false): number | undefined {
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
      this.errors.push(`"${where}" must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
      return undefined;
    }
    return v;
  }
  list(where: string, v: unknown, test: RegExp, max: number, example: string): string[] | undefined {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !test.test(x))) {
      this.errors.push(`"${where}" must be a list of at most ${max} ${example}.`);
      return undefined;
    }
    return [...new Set(v as string[])];
  }
}

/** Drop empty objects so "absent" stays absent. */
function prune<T extends Record<string, unknown>>(o: T): T | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined) continue;
    if (isObject(v)) {
      const p = prune(v);
      if (p !== undefined) out[k] = p;
    } else out[k] = v;
  }
  return Object.keys(out).length > 0 ? (out as T) : undefined;
}

/**
 * Parse and validate a team config file. Strict: every problem is listed, in plain English. Reads
 * version 2 and version 1. Pure.
 */
export function parseTeamConfig(text: string): TeamConfigParse {
  if (text.length > TEAM_CONFIG_MAX_BYTES) return { ok: false, errors: [`The file is larger than ${TEAM_CONFIG_MAX_BYTES / 1024} KB.`] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`The file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!isObject(raw)) return { ok: false, errors: ['The file must hold one JSON object.'] };
  const version = raw.version;
  if (typeof version === 'number' && Number.isInteger(version) && version > TEAM_CONFIG_VERSION) {
    return { ok: false, errors: [`"version" ${version} is newer than this copy of Ensemble reads. Update Ensemble.`] };
  }
  if (version === 1) return parseVersion1(raw);
  if (version !== 2) return { ok: false, errors: [`"version" must be ${TEAM_CONFIG_VERSION}.`] };
  const errors: string[] = [];
  const r = new Reader(errors);
  r.obj('the file', raw, [
    '$schema', 'version', 'workspace', 'auto_review', 'auto_post', 'auto_fix', 'review', 'dependencies', 'tracker',
    'related_repos', 'reporting', 'sandbox', 'reference_docs', 'bots', 'note',
  ]);
  const c: TeamConfig = { version: 2 };

  const ws = r.obj('workspace', raw.workspace, ['name', 'repos']);
  if (raw.workspace === undefined) errors.push('"workspace" is missing: name the workspace and list its repositories.');
  if (ws != null) {
    const name = ws.name;
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 80) errors.push('"workspace.name" must be text of 1 to 80 characters.');
    const repos: Record<string, TeamConfigRepoMode> = {};
    if (ws.repos !== undefined) {
      if (!Array.isArray(ws.repos) || ws.repos.length > TEAM_CONFIG_MAX_REPOS) {
        errors.push(`"workspace.repos" must be a list of at most ${TEAM_CONFIG_MAX_REPOS} repositories.`);
      } else {
        for (const item of ws.repos as unknown[]) {
          if (typeof item === 'string' && REPO.test(item)) repos[item.toLowerCase()] = 'watched';
          else if (isObject(item) && typeof item.repo === 'string' && REPO.test(item.repo)) {
            r.obj(`workspace.repos.${item.repo}`, item, ['repo', 'external']);
            const ext = r.bool(`workspace.repos.${item.repo}.external`, item.external);
            repos[item.repo.toLowerCase()] = ext === true ? 'external' : 'watched';
          } else errors.push('"workspace.repos": each entry is "owner/repo" or {"repo": "owner/repo", "external": true}.');
        }
      }
    }
    c.workspace = { ...(typeof name === 'string' ? { name: name.trim() } : {}), repos };
  }

  const ar = r.obj('auto_review', raw.auto_review, ['enabled', 'auto_fix', 'diagrams', 'story_checks_all_repos']);
  if (ar != null) {
    c.auto_review = {
      enabled: r.bool('auto_review.enabled', ar.enabled),
      auto_fix: r.bool('auto_review.auto_fix', ar.auto_fix),
      diagrams: r.bool('auto_review.diagrams', ar.diagrams),
      story_checks_all_repos: r.bool('auto_review.story_checks_all_repos', ar.story_checks_all_repos),
    };
  }

  const ap = r.obj('auto_post', raw.auto_post, ['enabled', 'scope', 'kinds', 'auto_verdict', 'resolve_own_threads', 'approve_impact', 'approve_leftovers']);
  if (ap != null) {
    c.auto_post = {
      enabled: r.bool('auto_post.enabled', ap.enabled),
      scope: r.oneOf('auto_post.scope', ap.scope, SCOPES),
      kinds: r.switches('auto_post.kinds', ap.kinds, Object.keys(TEAM_CONFIG_POST_KINDS)),
      auto_verdict: r.bool('auto_post.auto_verdict', ap.auto_verdict),
      resolve_own_threads: r.bool('auto_post.resolve_own_threads', ap.resolve_own_threads),
      approve_impact: r.switches('auto_post.approve_impact', ap.approve_impact, IMPACTS),
      approve_leftovers: r.oneOf('auto_post.approve_leftovers', ap.approve_leftovers, LEFTOVERS),
    };
  }

  const af = r.obj('auto_fix', raw.auto_fix, ['include', 'auto_push']);
  if (af != null) {
    c.auto_fix = {
      include: r.switches('auto_fix.include', af.include, Object.keys(TEAM_CONFIG_FIX_INCLUDE)),
      auto_push: r.bool('auto_fix.auto_push', af.auto_push),
    };
  }

  const rv = r.obj('review', raw.review, ['effort']);
  if (rv != null) c.review = { effort: r.oneOf('review.effort', rv.effort, AI_EFFORTS) };

  const dp = r.obj('dependencies', raw.dependencies, [
    'auto_merge', 'auto_approve', 'resolve_conflicts', 'ai_fix', 'max_level', 'security_only', 'ecosystems', 'trusted_bots',
  ]);
  if (dp != null) {
    let ecosystems: DependencyEcosystem[] | null | undefined;
    if (dp.ecosystems === null) ecosystems = null;
    else if (dp.ecosystems !== undefined) {
      const eco = dp.ecosystems;
      if (!Array.isArray(eco) || eco.length === 0 || eco.some((e) => typeof e !== 'string' || !(DEPENDENCY_ECOSYSTEMS as string[]).includes(e))) {
        errors.push(`"dependencies.ecosystems" must be null (every ecosystem) or a list from ${DEPENDENCY_ECOSYSTEMS.join(', ')}.`);
      } else ecosystems = [...new Set(eco as DependencyEcosystem[])].sort();
    }
    const bots = r.list('dependencies.trusted_bots', dp.trusted_bots, LOGIN, 20, 'GitHub logins, for example ["dependabot[bot]"]');
    c.dependencies = {
      auto_merge: r.bool('dependencies.auto_merge', dp.auto_merge),
      auto_approve: r.bool('dependencies.auto_approve', dp.auto_approve),
      resolve_conflicts: r.bool('dependencies.resolve_conflicts', dp.resolve_conflicts),
      ai_fix: r.bool('dependencies.ai_fix', dp.ai_fix),
      max_level: r.oneOf('dependencies.max_level', dp.max_level, DEPENDENCY_UPDATE_LEVELS),
      security_only: r.bool('dependencies.security_only', dp.security_only),
      ecosystems,
      trusted_bots: bots == null ? undefined : [...new Set(bots.map((b) => b.toLowerCase()))].sort(),
    };
  }

  const tr = r.obj('tracker', raw.tracker, ['kind', 'site', 'project_keys', 'match_scope']);
  if (tr != null) {
    let site: string | null | undefined;
    if (tr.site === null) site = null;
    else if (tr.site !== undefined) {
      if (typeof tr.site !== 'string' || !SITE.test(tr.site)) errors.push('"tracker.site" must be the tracker\'s https address, for example "https://acme.atlassian.net".');
      else site = tr.site.replace(/\/+$/, '');
    }
    c.tracker = {
      kind: r.oneOf('tracker.kind', tr.kind, TEAM_CONFIG_TRACKERS),
      site,
      project_keys: r.list('tracker.project_keys', tr.project_keys, PROJECT_KEY, 30, 'project keys in capitals, for example ["ABC"]'),
      match_scope: r.oneOf('tracker.match_scope', tr.match_scope, MATCH_SCOPES),
    };
  }

  if (raw.related_repos !== undefined) {
    const rr = raw.related_repos;
    if (!isObject(rr)) errors.push('"related_repos" must be an object of "owner/repo": ["owner/repo", …].');
    else {
      const keys = Object.keys(rr);
      if (keys.length > TEAM_CONFIG_MAX_RELATED_KEYS) errors.push(`"related_repos" may name at most ${TEAM_CONFIG_MAX_RELATED_KEYS} repositories.`);
      const out: Record<string, string[]> = {};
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
        const vals = [...new Set([...(out[own] ?? []), ...(list as string[]).map((x) => x.toLowerCase())])].filter((x) => x !== own).sort();
        if (vals.length > TEAM_CONFIG_MAX_RELATED_PER_REPO) {
          errors.push(`"related_repos.${k}" may list at most ${TEAM_CONFIG_MAX_RELATED_PER_REPO} repositories.`);
          continue;
        }
        out[own] = vals;
      }
      c.related_repos = out;
    }
  }

  const rp = r.obj('reporting', raw.reporting, ['working_hours', 'wait_budgets', 'sprint', 'comparison', 'hourly_cost_usd', 'chronology']);
  if (rp != null) {
    const wh = r.obj('reporting.working_hours', rp.working_hours, ['time_zone', 'days', 'start', 'end']);
    let working: NonNullable<TeamConfig['reporting']>['working_hours'];
    if (wh != null) {
      working = {};
      if (wh.time_zone !== undefined) {
        if (typeof wh.time_zone !== 'string' || wh.time_zone.length === 0 || wh.time_zone.length > 64) errors.push('"reporting.working_hours.time_zone" must be a time zone, for example "Europe/London".');
        else working.time_zone = wh.time_zone;
      }
      if (wh.days !== undefined) {
        const d = wh.days;
        if (!Array.isArray(d) || d.length === 0 || d.some((x) => !Number.isInteger(x) || (x as number) < 1 || (x as number) > 7)) {
          errors.push('"reporting.working_hours.days" must list days 1 (Monday) to 7 (Sunday).');
        } else working.days = [...new Set(d as number[])].sort((a, b) => a - b);
      }
      for (const k of ['start', 'end'] as const) {
        const v = wh[k];
        if (v === undefined) continue;
        if (typeof v !== 'string' || !CLOCK.test(v)) errors.push(`"reporting.working_hours.${k}" must be a time, for example "09:00".`);
        else working[k] = v;
      }
      if ((working.start === undefined) !== (working.end === undefined)) errors.push('"reporting.working_hours" needs both "start" and "end".');
      else if (working.start != null && working.end != null && clockMinutes(working.start) >= clockMinutes(working.end)) {
        errors.push('"reporting.working_hours": the day must end after it starts.');
      }
    }
    let budgets: Record<string, { good?: number; ok?: number }> | undefined;
    const wb = r.obj('reporting.wait_budgets', rp.wait_budgets, Object.keys(TEAM_CONFIG_BUDGETS));
    if (wb != null) {
      budgets = {};
      for (const k of Object.keys(TEAM_CONFIG_BUDGETS)) {
        const b = r.obj(`reporting.wait_budgets.${k}`, wb[k], ['good', 'ok']);
        if (b == null) continue;
        const good = r.number(`reporting.wait_budgets.${k}.good`, b.good, 0, 1000);
        const ok = r.number(`reporting.wait_budgets.${k}.ok`, b.ok, 0, 1000);
        if (good != null && ok != null && ok < good) errors.push(`"reporting.wait_budgets.${k}": "ok" cannot be tighter than "good".`);
        budgets[k] = { ...(good != null ? { good } : {}), ...(ok != null ? { ok } : {}) };
      }
    }
    const sp = r.obj('reporting.sprint', rp.sprint, ['cadence_days', 'start_date']);
    let sprint: { cadence_days?: number | null; start_date?: string | null } | undefined;
    if (sp != null) {
      sprint = {};
      if (sp.cadence_days === null) sprint.cadence_days = null;
      else {
        const n = r.number('reporting.sprint.cadence_days', sp.cadence_days, 1, 90, true);
        if (n != null) sprint.cadence_days = n;
      }
      if (sp.start_date === null) sprint.start_date = null;
      else if (sp.start_date !== undefined) {
        // Earlier exports wrote the stored anchor as a full UTC timestamp ("2026-09-02T00:00:00.000Z").
        // Such a file is still read, as its date: the store keeps only the day anyway.
        const day = typeof sp.start_date === 'string' && SPRINT_TIMESTAMP.test(sp.start_date) ? sp.start_date.slice(0, 10) : sp.start_date;
        if (typeof day !== 'string' || !DATE.test(day) || Number.isNaN(Date.parse(day))) errors.push('"reporting.sprint.start_date" must be a date, for example "2026-01-05".');
        else sprint.start_date = day;
      }
    }
    let cost: number | null | undefined;
    if (rp.hourly_cost_usd === null) cost = null;
    else cost = r.number('reporting.hourly_cost_usd', rp.hourly_cost_usd, 0, HOURLY_COST_MAX_USD);
    c.reporting = {
      working_hours: working,
      wait_budgets: budgets,
      sprint,
      comparison: r.oneOf('reporting.comparison', rp.comparison, COMPARISONS),
      hourly_cost_usd: cost,
      chronology: r.oneOf('reporting.chronology', rp.chronology, VIEWS),
    };
  }

  const sb = r.obj('sandbox', raw.sandbox, ['allowed_hosts']);
  if (sb != null) {
    const hosts = r.list('sandbox.allowed_hosts', sb.allowed_hosts, HOST, TEAM_CONFIG_MAX_HOSTS, 'host names, for example ["registry.acme.dev"]');
    c.sandbox = { allowed_hosts: hosts == null ? undefined : [...new Set(hosts.map((h) => h.toLowerCase()))].sort() };
  }

  const rd = r.obj('reference_docs', raw.reference_docs, ['in_review', 'urls']);
  if (rd != null) {
    let urls: string[] | undefined;
    if (rd.urls !== undefined) {
      const u = rd.urls;
      if (!Array.isArray(u) || u.length > TEAM_CONFIG_MAX_DOC_URLS || u.some((x) => typeof x !== 'string' || !isHttpsUrl(x))) {
        errors.push(`"reference_docs.urls" must be a list of at most ${TEAM_CONFIG_MAX_DOC_URLS} https addresses.`);
      } else urls = [...new Set(u as string[])];
    }
    c.reference_docs = { in_review: r.bool('reference_docs.in_review', rd.in_review), urls };
  }

  if (raw.bots !== undefined) {
    if (!Array.isArray(raw.bots) || raw.bots.length > TEAM_CONFIG_MAX_BOTS) errors.push(`"bots" must be a list of at most ${TEAM_CONFIG_MAX_BOTS} bots.`);
    else {
      const bots: Record<string, TeamConfigBot> = {};
      for (const item of raw.bots as unknown[]) {
        if (!isObject(item) || typeof item.login !== 'string' || !LOGIN.test(item.login)) {
          errors.push('"bots": each entry needs a "login", for example {"login": "coderabbitai[bot]", "role": "review"}.');
          continue;
        }
        const where = `bots.${item.login}`;
        r.obj(where, item, ['login', 'automated', 'role', 'kind', 'label', 'monthly_usd', 'cost_model']);
        const bot: TeamConfigBot = {
          automated: r.bool(`${where}.automated`, item.automated),
          role: r.oneOf(`${where}.role`, item.role, REVIEWER_ROLES),
          cost_model: r.oneOf(`${where}.cost_model`, item.cost_model, COST_MODELS),
        };
        if (item.kind === null) bot.kind = null;
        else if (item.kind !== undefined) {
          if (typeof item.kind !== 'string' || !KIND.test(item.kind)) errors.push(`"${where}.kind" must be a vendor name such as "coderabbit", or null.`);
          else bot.kind = item.kind;
        }
        if (item.label === null) bot.label = null;
        else if (item.label !== undefined) {
          if (typeof item.label !== 'string' || item.label.length > 60) errors.push(`"${where}.label" must be text of at most 60 characters.`);
          else bot.label = item.label;
        }
        if (item.monthly_usd === null) bot.monthly_usd = null;
        else {
          const n = r.number(`${where}.monthly_usd`, item.monthly_usd, 0, 21474836.47);
          if (n != null) bot.monthly_usd = Math.round(n * 100) / 100;
        }
        bots[item.login.toLowerCase()] = prune(bot as Record<string, unknown>) ?? {};
      }
      c.bots = bots;
    }
  }

  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string' || raw.note.length > 500) errors.push('"note" must be text of at most 500 characters.');
    else c.note = raw.note;
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, config: { ...(prune(c as unknown as Record<string, unknown>) as unknown as TeamConfig), version: 2 } };
}

/**
 * VERSION 1 (the old `.ensemble/policy.json`): its `false` values become starting settings. `true` meant
 * "no rule" there and sets nothing. No workspace, no repositories. Pure.
 */
function parseVersion1(raw: Record<string, unknown>): TeamConfigParse {
  const errors: string[] = [];
  const r = new Reader(errors);
  r.obj('the file', raw, ['$schema', 'version', 'automation', 'ai', 'dependencies', 'note']);
  const keys = ['auto_review', 'auto_post', 'auto_fix', 'auto_push', 'auto_resolve', 'dependencies'] as const;
  const a = r.switches('automation', raw.automation, keys) ?? {};
  const ai = r.obj('ai', raw.ai, ['approve']);
  const approve = ai == null ? undefined : r.bool('ai.approve', ai.approve);
  const deps = r.obj('dependencies', raw.dependencies, ['trusted_bots']);
  const bots = deps == null ? undefined : r.list('dependencies.trusted_bots', deps.trusted_bots, LOGIN, 20, 'GitHub logins');
  let note: string | undefined;
  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string' || raw.note.length > 500) errors.push('"note" must be text of at most 500 characters.');
    else note = raw.note;
  }
  if (errors.length > 0) return { ok: false, errors };
  const off = (k: (typeof keys)[number]) => (a[k] === false ? false : undefined);
  const depsOff = off('dependencies');
  const c: TeamConfig = {
    version: 1,
    auto_review: { enabled: off('auto_review'), auto_fix: off('auto_fix') },
    auto_post: {
      enabled: off('auto_post'),
      resolve_own_threads: off('auto_resolve'),
      approve_impact: approve === false ? { high: false, medium: false, low: false } : undefined,
    },
    auto_fix: { auto_push: off('auto_push') },
    dependencies: {
      auto_merge: depsOff,
      auto_approve: depsOff,
      resolve_conflicts: depsOff,
      ai_fix: depsOff,
      trusted_bots: bots == null ? undefined : [...new Set(bots.map((b) => b.toLowerCase()))].sort(),
    },
    note,
  };
  return { ok: true, config: { ...(prune(c as unknown as Record<string, unknown>) as unknown as TeamConfig), version: 1 } };
}

function isHttpsUrl(s: string): boolean {
  return s.length <= 2048 && /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/[^\s]*)?$/.test(s);
}

/** A tiny https URL split (the shared package has no `URL` type): host and path, query and fragment dropped. */
function splitUrl(input: string): { protocol: string; host: string; path: string } | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i.exec(input);
  if (m == null) return null;
  const host = (m[2] ?? '').toLowerCase();
  if (host.includes('@')) return null;
  return { protocol: (m[1] ?? '').toLowerCase(), host: host.replace(/:443$/, ''), path: m[3] ?? '' };
}

/** "09:30" → 570. */
export function clockMinutes(s: string): number {
  const [h, m] = s.split(':');
  return Number(h) * 60 + Number(m);
}
/** 570 → "09:30". */
export function minutesClock(n: number): string {
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

// ── The link ────────────────────────────────────────────────────────────────────────────────────

/**
 * A pasted GitHub link to a file, split but not yet resolved: the ref may hold slashes, so the backend
 * tries each split (`teamConfigRefCandidates`) against GitHub. `commit` is set when the ref is a full
 * commit SHA (a pinned version: it never changes, so it is never checked again).
 */
export interface TeamConfigLink {
  owner: string;
  repo: string;
  /** Everything after `blob/` (or the raw host's repo), split on `/`, at least two segments. */
  rest: string[];
}

export type TeamConfigLinkParse = { ok: true; link: TeamConfigLink } | { ok: false; error: string };

const NOT_A_FILE = 'Paste the link to the file on GitHub, for example https://github.com/acme/platform/blob/main/ensemble/team.json.';

/**
 * Parse a pasted link. Accepted: `https://github.com/<o>/<r>/blob/<ref>/<path>`, the same with `raw/`,
 * and `https://raw.githubusercontent.com/<o>/<r>/<ref>/<path>` (also with `refs/heads/`). Only GitHub
 * links. Pure.
 */
export function parseTeamConfigLink(input: string): TeamConfigLinkParse {
  const url = splitUrl(input.trim());
  if (url == null) return { ok: false, error: NOT_A_FILE };
  if (url.protocol !== 'https') return { ok: false, error: 'Only https GitHub links are read.' };
  const host = url.host;
  const parts = url.path.split('/').filter((p) => p.length > 0).map((p) => safeDecode(p));
  if (parts.some((p) => p == null || p === '..' || p === '.')) return { ok: false, error: NOT_A_FILE };
  const seg = parts as string[];
  let owner: string | undefined;
  let repo: string | undefined;
  let rest: string[] = [];
  if (host === 'github.com' || host === 'www.github.com') {
    if (seg.length < 5 || (seg[2] !== 'blob' && seg[2] !== 'raw')) return { ok: false, error: NOT_A_FILE };
    [owner, repo] = seg;
    rest = seg.slice(3);
  } else if (host === 'raw.githubusercontent.com') {
    if (seg.length < 4) return { ok: false, error: NOT_A_FILE };
    [owner, repo] = seg;
    rest = seg.slice(2);
    if (rest[0] === 'refs' && rest[1] === 'heads' && rest.length >= 4) rest = rest.slice(2);
  } else {
    return { ok: false, error: 'Only links to github.com are read.' };
  }
  if (owner == null || repo == null || !REPO.test(`${owner}/${repo}`) || rest.length < 2) return { ok: false, error: NOT_A_FILE };
  return { ok: true, link: { owner, repo, rest } };
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** The (ref, path) splits to try, shortest ref first. A 40-hex first segment is a commit. */
export function teamConfigRefCandidates(link: TeamConfigLink): Array<{ ref: string; path: string; refKind: 'branch' | 'commit' }> {
  const out: Array<{ ref: string; path: string; refKind: 'branch' | 'commit' }> = [];
  for (let i = 1; i < link.rest.length && i <= 6; i++) {
    const ref = link.rest.slice(0, i).join('/');
    out.push({ ref, path: link.rest.slice(i).join('/'), refKind: /^[0-9a-f]{40}$/i.test(ref) ? 'commit' : 'branch' });
  }
  return out;
}

/** The canonical link for a resolved source (what Settings shows and what "same link" compares). */
export function teamConfigCanonicalUrl(s: { owner: string; repo: string; ref: string; path: string }): string {
  const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${s.owner}/${s.repo}/blob/${enc(s.ref)}/${enc(s.path)}`;
}

// ── Changes, in words ────────────────────────────────────────────────────────────────────────────

/** One setting the file sets: its path in the file and its value (a list or a scalar). */
export interface TeamConfigLeaf {
  path: string[];
  value: unknown;
}

/** Every leaf the config sets, in file order. Lists are one leaf; `version` and `note` are not settings. */
export function teamConfigLeaves(c: TeamConfig): TeamConfigLeaf[] {
  const out: TeamConfigLeaf[] = [];
  const walk = (v: unknown, path: string[]) => {
    if (isObject(v)) for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
    else if (v !== undefined) out.push({ path, value: v });
  };
  for (const [k, v] of Object.entries(c)) {
    if (k === 'version' || k === 'note') continue;
    walk(v, [k]);
  }
  return out;
}

/** A config holding only the given leaves (what Accept and the switch-off pass apply). Pure. */
export function teamConfigWithLeaves(version: 1 | 2, leaves: readonly TeamConfigLeaf[]): TeamConfig {
  const root: Record<string, unknown> = { version };
  for (const { path, value } of leaves) {
    let node = root;
    path.forEach((k, i) => {
      if (i === path.length - 1) node[k] = value;
      else {
        if (!isObject(node[k])) node[k] = {};
        node = node[k] as Record<string, unknown>;
      }
    });
  }
  return root as unknown as TeamConfig;
}

export const leafKey = (path: readonly string[]): string => JSON.stringify(path);

/** One change a newer version of the file makes, in words. */
export interface TeamConfigChange {
  /** `leafKey` of the setting. */
  key: string;
  words: string;
  /** Switches something on, adds or sets something: waits for Accept. False: turns something off,
   *  applied at once. */
  enabling: boolean;
}

const ON_OFF = (v: unknown) => (v ? 'on' : 'off');
const listWords = (v: unknown) => (Array.isArray(v) ? (v.length === 0 ? 'none' : v.join(', ')) : String(v));

const SWITCH_LABEL: Record<string, string> = {
  '["auto_review","enabled"]': 'Auto review',
  '["auto_review","auto_fix"]': 'Auto fix after an auto review',
  '["auto_review","diagrams"]': 'Diagrams with every auto review',
  '["auto_review","story_checks_all_repos"]': 'Story checks across all repositories',
  '["auto_post","enabled"]': 'Posting AI reviews automatically',
  '["auto_post","auto_verdict"]': 'The auto verdict (approve or ask for changes)',
  '["auto_post","resolve_own_threads"]': 'Resolving your Ensemble threads when addressed',
  '["auto_fix","auto_push"]': 'Pushing a clean auto fix automatically',
  '["dependencies","auto_merge"]': 'Merging dependency updates when checks pass',
  '["dependencies","auto_approve"]': 'Approving dependency updates',
  '["dependencies","resolve_conflicts"]': 'Resolving dependency conflicts',
  '["dependencies","ai_fix"]': 'Fixing dependency PRs with AI',
  '["dependencies","security_only"]': 'Security updates only',
  '["reference_docs","in_review"]': 'Reference docs in AI reviews',
};
const POST_KIND_WORDS: Record<string, string> = {
  blockers: 'blockers', warnings: 'warnings', nits: 'nits', questions: 'questions', ci_failures: 'CI failure causes',
  story_gaps: 'story gaps', sonar: 'SonarCloud issues', not_asked_for: '"Not asked for" items',
};
const FIX_WORDS: Record<string, string> = {
  conflicts: 'merge conflicts', findings: 'this review’s findings', earlier_findings: 'earlier findings',
  judged_threads: 'threads the review judged', untouched_threads: 'unanswered threads', ci_failures: 'CI failures',
  sonar: 'SonarCloud issues', style_bots: 'style bot threads',
};
const TRACKER_WORDS: Record<TrackerProvider, string> = { jira: 'Jira', github: 'GitHub Issues', linear: 'Linear', notion: 'Notion' };

/** One leaf in words ("Auto review: on."). Pure. */
export function describeTeamConfigLeaf(path: readonly string[], value: unknown): string {
  const key = leafKey(path);
  const label = SWITCH_LABEL[key];
  if (label != null) return `${label}: ${ON_OFF(value)}.`;
  const [a, b, c2] = path;
  if (a === 'workspace' && b === 'name') return `Workspace name: ${String(value)}.`;
  if (a === 'workspace' && b === 'repos') return value === 'external' ? `Repository ${c2} (external).` : `Repository ${c2}.`;
  if (a === 'auto_post' && b === 'scope') return value === 'all' ? 'Auto-post on every PR auto review covers.' : 'Auto-post only on your PRs and PRs you review.';
  if (a === 'auto_post' && b === 'kinds') return `Auto-post ${POST_KIND_WORDS[c2 ?? ''] ?? c2}: ${ON_OFF(value)}.`;
  if (a === 'auto_post' && b === 'approve_impact') return `Auto-approve ${c2} impact PRs: ${ON_OFF(value)}.`;
  if (a === 'auto_post' && b === 'approve_leftovers') {
    return `Auto-approve with ${value === 'none' ? 'nothing left' : value === 'nits' ? 'only nits left' : 'only nits and questions left'}.`;
  }
  if (a === 'auto_fix' && b === 'include') return `Auto fix includes ${FIX_WORDS[c2 ?? ''] ?? c2}: ${ON_OFF(value)}.`;
  if (a === 'review' && b === 'effort') return `Review effort: ${String(value)}.`;
  if (a === 'dependencies' && b === 'max_level') return `Dependency automation acts on ${String(value)} updates and smaller.`;
  if (a === 'dependencies' && b === 'ecosystems') return value == null ? 'Dependency automation covers every ecosystem.' : `Dependency automation covers ${listWords(value)}.`;
  if (a === 'dependencies' && b === 'trusted_bots') return `Trusted dependency bots: ${listWords(value)}.`;
  if (a === 'tracker' && b === 'kind') return `Tracker: ${TRACKER_WORDS[value as TrackerProvider] ?? String(value)}. Each person connects their own account.`;
  if (a === 'tracker' && b === 'site') return value == null ? 'Tracker site: none.' : `Tracker site: ${String(value)}.`;
  if (a === 'tracker' && b === 'project_keys') return `Tracker projects: ${listWords(value)}.`;
  if (a === 'tracker' && b === 'match_scope') return value === 'title' ? 'Tickets match on PR titles.' : 'Tickets match on PR titles and branch names.';
  if (a === 'related_repos') return `Reviews of ${b} also read ${listWords(value)}.`;
  if (a === 'reporting' && b === 'working_hours') {
    if (c2 === 'time_zone') return `Working hours time zone: ${String(value)}.`;
    if (c2 === 'days') return `Working days: ${(value as number[]).map((d) => DAY[d] ?? d).join(', ')}.`;
    return `Working day ${c2 === 'start' ? 'starts' : 'ends'} at ${String(value)}.`;
  }
  if (a === 'reporting' && b === 'wait_budgets') return `${BUDGET_WORDS[c2 ?? ''] ?? c2} budget, ${path[3] === 'ok' ? 'acceptable' : 'good'}: ${String(value)} working hours.`;
  if (a === 'reporting' && b === 'sprint') {
    if (c2 === 'cadence_days') return value == null ? 'No sprint cadence.' : `Sprints last ${String(value)} days.`;
    return value == null ? 'No sprint start date.' : `Sprints start on ${String(value)}.`;
  }
  if (a === 'reporting' && b === 'comparison') return value === 'sprint' ? 'Reports compare sprints.' : `Reports compare the last ${value === 'rolling_7' ? '7' : '14'} days.`;
  if (a === 'reporting' && b === 'hourly_cost_usd') return value == null ? 'No hourly cost.' : `Hourly cost: US$${String(value)}.`;
  if (a === 'reporting' && b === 'chronology') return value === 'people' ? 'Chronology counts people only.' : 'Chronology counts people and bots.';
  if (a === 'sandbox' && b === 'allowed_hosts') return `Sandbox may reach: ${listWords(value)}.`;
  if (a === 'reference_docs' && b === 'urls') return `Reference docs: ${listWords(value)}.`;
  if (a === 'bots') {
    const login = b ?? '';
    if (c2 === 'automated') return `${login} is ${value ? 'a bot' : 'a person'}.`;
    if (c2 === 'role') return `${login} role: ${String(value).replace('_', ' ')}.`;
    if (c2 === 'kind') return value == null ? `${login}: no vendor.` : `${login} vendor: ${String(value)}.`;
    if (c2 === 'label') return value == null ? `${login}: no name.` : `${login} name: ${String(value)}.`;
    if (c2 === 'monthly_usd') return value == null ? `${login}: no price.` : `${login} price: US$${String(value)} a month.`;
    if (c2 === 'cost_model') return `${login} is priced ${value === 'per_seat' ? 'per seat' : 'flat'}.`;
  }
  return `${path.join('.')}: ${JSON.stringify(value)}.`;
}
const DAY: Record<number, string> = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' };
const BUDGET_WORDS: Record<string, string> = { first_look: 'First look', reply: 'Reply to review', land: 'Approved to merged', lead: 'Opened to merged' };

/** Does setting `path` from `before` to `after` switch something OFF (or narrow it)? */
export function isTeamConfigSwitchOff(path: readonly string[], before: unknown, after: unknown): boolean {
  if (after === false && before !== false) {
    // A bot marked "a person" is not an automation switched off.
    return !(path[0] === 'bots' && path[2] === 'automated');
  }
  const key = leafKey(path);
  if (key === '["dependencies","security_only"]') return after === true && before !== true;
  if (key === '["auto_post","scope"]') return after === 'mine' && before === 'all';
  if (key === '["dependencies","trusted_bots"]' && Array.isArray(before) && Array.isArray(after)) {
    return after.length < before.length && after.every((b) => before.includes(b));
  }
  return false;
}

/**
 * WHAT A NEWER VERSION CHANGES, against the version last applied (never against the workspace's
 * current settings: those are the reader's to change). A leaf the new version adds or changes is a
 * change; a leaf it drops changes nothing (starting settings; repositories are never removed). Pure.
 */
export function teamConfigChanges(applied: TeamConfig | null, seen: TeamConfig): TeamConfigChange[] {
  const before = new Map((applied == null ? [] : teamConfigLeaves(applied)).map((l) => [leafKey(l.path), l.value]));
  const out: TeamConfigChange[] = [];
  for (const leaf of teamConfigLeaves(seen)) {
    const key = leafKey(leaf.path);
    const was = before.get(key);
    if (before.has(key) && JSON.stringify(was) === JSON.stringify(leaf.value)) continue;
    const words = leaf.path[0] === 'workspace' && leaf.path[1] === 'repos'
      ? `Add ${leaf.path[2]} to the workspace${leaf.value === 'external' ? ' (external)' : ''}.`
      : leaf.path[0] === 'workspace' && leaf.path[1] === 'name'
        ? `Rename the workspace to ${String(leaf.value)}.`
        : describeTeamConfigLeaf(leaf.path, leaf.value);
    out.push({ key, words, enabling: !isTeamConfigSwitchOff(leaf.path, was, leaf.value) });
  }
  return out;
}

/** The leaves of `seen` named by these change keys. */
export function teamConfigLeavesFor(seen: TeamConfig, keys: readonly string[]): TeamConfigLeaf[] {
  const want = new Set(keys);
  return teamConfigLeaves(seen).filter((l) => want.has(leafKey(l.path)));
}

/** The config's settings in words (the preview of a first Apply). Repositories and the name are listed apart. */
export function describeTeamConfig(c: TeamConfig): string[] {
  return teamConfigLeaves(c)
    .filter((l) => l.path[0] !== 'workspace')
    .map((l) => describeTeamConfigLeaf(l.path, l.value));
}

// ── Export ───────────────────────────────────────────────────────────────────────────────────────

/**
 * THE FILE TEXT for a config (the export, and a round trip of a parsed file). Version 2 always;
 * deterministic key order; repositories and bots as lists, sorted. Pure: `parseTeamConfig(
 * exportTeamConfig(c))` gives `c` back (pinned by a test).
 */
export function exportTeamConfig(c: TeamConfig): string {
  const doc: Record<string, unknown> = { version: TEAM_CONFIG_VERSION };
  const repos = Object.entries(c.workspace?.repos ?? {}).sort(([a], [b]) => a.localeCompare(b));
  doc.workspace = {
    name: c.workspace?.name ?? 'Workspace',
    repos: repos.map(([repo, mode]) => (mode === 'external' ? { repo, external: true } : repo)),
  };
  for (const k of ['auto_review', 'auto_post', 'auto_fix', 'review', 'dependencies', 'tracker', 'related_repos', 'reporting', 'sandbox', 'reference_docs'] as const) {
    if (c[k] !== undefined) doc[k] = c[k];
  }
  if (c.bots != null && Object.keys(c.bots).length > 0) {
    doc.bots = Object.entries(c.bots)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([login, bot]) => ({ login, ...bot }));
  }
  if (c.note != null) doc.note = c.note;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// ── The licence gate for organisation features ──────────────────────────────────────────────────

/**
 * Organisation features (the team config) work while this copy holds a VALID licence key, or during its
 * one 30-day evaluation. Team size does not matter: a small team asks for a free key.
 */
export function orgFeaturesUnlocked(status: Pick<LicenceStatusResponse, 'licence' | 'reminder'>, nowMs: number): boolean {
  if (status.licence?.ok === true) return true;
  const ends = status.reminder.evaluationEndsAt;
  return ends != null && Date.parse(ends) > nowMs;
}

// ── The wire ────────────────────────────────────────────────────────────────────────────────────

/** Where a config is read from, once resolved. */
export interface TeamConfigSource {
  /** The canonical github.com link. */
  url: string;
  owner: string;
  repo: string;
  ref: string;
  /** A commit link is a pinned version: it is never checked again. */
  refKind: 'branch' | 'commit';
  path: string;
}

/** POST /api/team-config/preview. `workspaceId`: the current workspace (used only by a version-1 file). */
export interface TeamConfigPreviewBody {
  url: string;
  workspaceId?: number;
}

export interface TeamConfigMove {
  repoId: number;
  repo: string;
  fromWorkspaceId: number;
  fromWorkspace: string;
}

/** What Apply will do, before anything is written. */
export interface TeamConfigPreviewResponse {
  source: TeamConfigSource;
  version: 1 | 2;
  /** sha256 of the text previewed: Apply names it, so a file changed in between is not applied unseen. */
  fileHash: string;
  workspace: {
    /** create: a new workspace · update: an existing one (matched by the same link, else by exact name;
     *  a version-1 file updates the current workspace). */
    action: 'create' | 'update';
    workspaceId: number | null;
    name: string;
    matchedBy: 'link' | 'name' | 'current' | null;
  };
  repos: {
    /** Not in Ensemble yet: added and synced. */
    toAdd: string[];
    /** Already in this workspace. */
    alreadyHere: string[];
    /** In another workspace: moved only when ticked. */
    toMove: TeamConfigMove[];
    /** External repositories that live in another workspace: added here as External, not moved. */
    externalElsewhere: string[];
  };
  /** The settings it sets, in words (a first apply), or the changes since the version last applied. */
  settings: string[];
  note: string | null;
}

/** POST /api/team-config/apply. */
export interface TeamConfigApplyBody {
  url: string;
  fileHash: string;
  workspaceId?: number;
  /** The repositories in other workspaces the reader ticked to move. Unticked ones stay put. */
  moveRepoIds: number[];
}

/** One repository's loading state after Apply. */
export type TeamConfigRepoState =
  | 'waiting'
  | 'adding'
  | 'first_sync'
  | 'backfilling'
  | 'paused'
  | 'ready'
  | 'failed'
  | 'no_access'
  /** In another workspace and not moved (the reader left it there). */
  | 'elsewhere';

export interface TeamConfigRepoProgress {
  repo: string;
  repoId: number | null;
  mode: TeamConfigRepoMode;
  state: TeamConfigRepoState;
  /** The sync's percent while it runs. */
  percent: number | null;
  /** Paused: when GitHub's rate limit resumes (ISO). */
  resumeAt: string | null;
  /** Failed: why, in words. */
  message: string | null;
}

/** GET /api/team-config?workspace=<id>. */
export interface TeamConfigResponse {
  workspaceId: number;
  /** This copy may preview, apply, accept and check (a licence key or the evaluation). */
  licensed: boolean;
  config: {
    source: TeamConfigSource;
    appliedAt: string;
    checkedAt: string | null;
    /** The last check failed: why (the file was moved, access was lost, it is no longer valid). */
    checkError: string | null;
    note: string | null;
    /** Changes in the newest version seen that wait for Accept. */
    pending: TeamConfigChange[];
    /** Changes in the newest version that switched something off, already applied. */
    autoApplied: TeamConfigChange[];
    /** The version Accept would apply (sha256), null when nothing is pending. */
    seenHash: string | null;
    repos: TeamConfigRepoProgress[];
    /** Repositories in the workspace that the file does not list (never removed). */
    notInConfig: Array<{ repoId: number; repo: string }>;
    /** While repositories load: how many are ready of how many. Null when done. */
    loading: { ready: number; total: number } | null;
  } | null;
}

/** POST /api/team-config/accept?workspace=<id>: apply the pending changes of exactly this version. */
export interface TeamConfigAcceptBody {
  seenHash: string;
}

/** GET /api/team-config/loading: every workspace still loading (the toast). */
export interface TeamConfigLoadingResponse {
  workspaces: Array<{ workspaceId: number; name: string; ready: number; total: number }>;
}

/** Where "Raise a pull request" puts the exported file, in the repository the reader picks. */
export const TEAM_CONFIG_REPO_PATH = '.ensemble/workspace.json';

/** GET /api/team-config/export?workspace=<id>. */
export interface TeamConfigExportResponse {
  workspaceId: number;
  json: string;
  /** sha256 of `json`: "Raise a pull request" names it, so the file the reader saw is the file proposed. */
  fileHash: string;
  /** The workspace's repositories, for the pull request's repository list (External ones marked). */
  repos: Array<{ repoId: number; repo: string; external: boolean }>;
}

/** POST /api/team-config/export/pr?workspace=<id>: propose the exported file in one of the workspace's repos. */
export interface TeamConfigExportPrBody {
  repoId: number;
  fileHash: string;
}

export interface TeamConfigExportPrResponse {
  /** owner/name. */
  repo: string;
  number: number;
  url: string;
  branch: string;
  /** True when the same file was already proposed in an open pull request: that one is returned. */
  existing: boolean;
  /** The file's link on the default branch: paste it in Settings → Team config once the pull request merges. */
  linkAfterMerge: string;
}

/** POST /api/team-config/apply and /accept: the new state, and what could not be written, in words. */
export interface TeamConfigApplyResponse {
  state: TeamConfigResponse;
  problems: string[];
}
