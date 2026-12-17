// A TEAM CONFIG'S SETTINGS, WRITTEN AND READ (docs/TEAM-CONFIG.md; the format is shared `team-config.ts`).
//
// `applyTeamConfigSettings` writes every setting a config (or a part of one: Accept and the switch-off pass
// pass only the changed leaves) names, each through that setting's ONE writer:
//   auto review, auto-post, auto fix, the review effort → `setWorkspaceAutoReview`;
//   dependency automation → `setDependencyAutomation` (trusted bots by login, among the workspace's dependency bots);
//   the tracker → `writeWorkspaceTracker` (imported LAZILY: tracker/runtime.ts opens the DB at import);
//   related repositories → `setRelatedRepos`, ADDED to the workspace's own (never replaced);
//   working hours, wait budgets, the Chronology view → db/flow-settings.ts;
//   sprint, comparison, hourly cost → the platform's store (`teamConfigPlatformSettings`);
//   sandbox hosts → `addSandboxAllowedHost` (added, never removed);
//   reference docs → `writeDocsInReview`, and a URL document added (and built) when the library lacks it;
//   bots → `setWorkspaceReviewer` / `setReviewerCost`.
// ⚠ STARTING SETTINGS: written once, then the reader's. Nothing here locks or re-applies.
// ⚠ A bot this workspace has not seen yet (its repositories still loading) cannot be marked: it is returned in
//   `waiting`, and the repo load job applies the bots again as repositories finish their first sync.
// `readTeamConfigOfWorkspace` is the reverse: the workspace as a config (the export).
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  clockMinutes,
  minutesClock,
  TEAM_CONFIG_BUDGETS,
  TEAM_CONFIG_FIX_INCLUDE,
  TEAM_CONFIG_MAX_RELATED_PER_REPO,
  TEAM_CONFIG_POST_KINDS,
  validateFlowSettings,
  type AiEffort,
  type DependencyAutomationPatch,
  type FlowSettings,
  type SetWorkspaceAutoReviewBody,
  type TeamConfig,
  type TeamConfigBot,
  type TeamConfigRepoMode,
  type TrackerProvider,
  type WorkspaceProSettingsUpdate,
} from '@pierre-review/shared';
import { db, schema } from '../db/client.js';
import { getWorkspaceFlowView, setWorkspaceFlowSettings, setWorkspaceFlowView } from '../db/flow-settings.js';
import { setReviewerCost, setWorkspaceReviewer } from '../db/queries.js';
import { getRelatedRepoPairs, setRelatedRepos } from '../db/related-repos.js';
import { addSandboxAllowedHost, listSandboxAllowedHosts } from '../db/sandbox-allowed-hosts.js';
import { getDependencyAutomation, setDependencyAutomation } from '../merge/dependency-automation.js';
import type { AgentContext } from '../review/agent-context.js';
import { readWorkspaceAutoReview, setWorkspaceAutoReview } from '../review/claude-review/auto-settings.js';
import { teamConfigPlatformSettings } from './platform-settings.js';

export interface TeamConfigApplyOutcome {
  /** Settings that could not be written, in words (shown once after Apply). */
  problems: string[];
  /** Bot logins not seen in this workspace yet: applied again as repositories load. */
  waiting: string[];
}

/** The workspace's repositories, `owner/name` lower-cased → id (home or External). */
export async function workspaceRepoIdsByName(accountId: number, workspaceId: number): Promise<Map<string, number>> {
  const [home, extra] = await Promise.all([
    db
      .select({ repoId: schema.workspaceRepos.repoId })
      .from(schema.workspaceRepos)
      .where(and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.workspaceId, workspaceId)))
      .execute(),
    db
      .select({ repoId: schema.workspaceExternalRepos.repoId })
      .from(schema.workspaceExternalRepos)
      .where(and(eq(schema.workspaceExternalRepos.accountId, accountId), eq(schema.workspaceExternalRepos.workspaceId, workspaceId)))
      .execute(),
  ]);
  const ids = [...new Set([...home, ...extra].map((r) => r.repoId))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name })
    .from(schema.repos)
    .where(and(eq(schema.repos.accountId, accountId), inArray(schema.repos.id, ids)))
    .execute();
  return new Map(rows.map((r) => [`${r.owner}/${r.name}`.toLowerCase(), r.id]));
}

const defined = <T extends Record<string, unknown>>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

function switchesToApp<K extends string>(map: Record<string, K>, v: Record<string, boolean> | undefined): Partial<Record<K, boolean>> | undefined {
  if (v == null) return undefined;
  const out: Partial<Record<K, boolean>> = {};
  for (const [k, b] of Object.entries(v)) {
    const app = map[k];
    if (app != null) out[app] = b;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The auto-review writer's body for a config (only what it names). */
export function autoReviewBodyOf(c: TeamConfig): SetWorkspaceAutoReviewBody {
  const ar = c.auto_review ?? {};
  const ap = c.auto_post;
  const af = c.auto_fix;
  const post = ap == null ? undefined : defined({
    enabled: ap.enabled,
    scope: ap.scope,
    kinds: switchesToApp(TEAM_CONFIG_POST_KINDS, ap.kinds),
    autoVerdict: ap.auto_verdict,
    resolveOwnPrs: ap.resolve_own_threads,
    approveImpact: ap.approve_impact != null && Object.keys(ap.approve_impact).length > 0 ? ap.approve_impact : undefined,
    approveLeftovers: ap.approve_leftovers,
  });
  const fix = af == null ? undefined : defined({ include: switchesToApp(TEAM_CONFIG_FIX_INCLUDE, af.include), autoPush: af.auto_push });
  return defined({
    enabled: ar.enabled,
    autoFixEnabled: ar.auto_fix,
    autoDiagramsEnabled: ar.diagrams,
    storyCheckAllRepos: ar.story_checks_all_repos,
    reviewEffort: c.review?.effort,
    autoPost: post != null && Object.keys(post).length > 0 ? post : undefined,
    autoFix: fix != null && Object.keys(fix).length > 0 ? fix : undefined,
  }) as SetWorkspaceAutoReviewBody;
}

/** Write every setting the config names. Never throws for one failed area: it is listed in `problems`. */
export async function applyTeamConfigSettings(
  ctx: AgentContext,
  accountId: number,
  workspaceId: number,
  c: TeamConfig,
): Promise<TeamConfigApplyOutcome> {
  const out: TeamConfigApplyOutcome = { problems: [], waiting: [] };
  const step = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      ctx.log.warn(`team config: ${what} not applied: ${err instanceof Error ? err.message : String(err)}`);
      out.problems.push(`${what} could not be saved.`);
    }
  };

  const body = autoReviewBodyOf(c);
  if (Object.keys(body).length > 0) {
    await step('Auto review settings', async () => {
      await setWorkspaceAutoReview(ctx, accountId, workspaceId, body);
    });
  }

  const d = c.dependencies;
  if (d != null) {
    await step('Dependency automation', async () => {
      const patch: DependencyAutomationPatch = defined({
        autoMerge: d.auto_merge,
        autoApprove: d.auto_approve,
        autoResolveConflicts: d.resolve_conflicts,
        autoFix: d.ai_fix,
        maxLevel: d.max_level,
        securityOnly: d.security_only,
        ecosystems: d.ecosystems,
      });
      if (d.trusted_bots != null) {
        const bots = (await getDependencyAutomation(accountId, workspaceId))?.bots ?? [];
        const want = new Set(d.trusted_bots);
        patch.trustedBotIds = bots.filter((b) => want.has(b.login.toLowerCase())).map((b) => b.userId);
        const seen = new Set(bots.map((b) => b.login.toLowerCase()));
        for (const login of d.trusted_bots) if (!seen.has(login)) out.waiting.push(login);
      }
      if (Object.keys(patch).length > 0) await setDependencyAutomation(accountId, workspaceId, patch);
    });
  }

  const t = c.tracker;
  if (t != null && Object.keys(t).length > 0) {
    await step('The tracker', async () => {
      const { trackerContext } = await import('../tracker/runtime.js');
      const { readWorkspaceTracker, writeWorkspaceTracker } = await import('../tracker/settings.js');
      const tctx = trackerContext();
      const before = await readWorkspaceTracker(tctx, accountId, workspaceId);
      const saved = await writeWorkspaceTracker(tctx, accountId, workspaceId, {
        issue: defined({ provider: t.kind, baseUrl: t.site, projectKeys: t.project_keys, matchScope: t.match_scope }),
      });
      if (before.issue.provider !== saved.issue.provider || before.issue.baseUrl !== saved.issue.baseUrl) {
        const { writeSettingEvent } = await import('../db/setting-event-write.js');
        const words: Record<TrackerProvider, string> = { jira: 'Jira', github: 'GitHub Issues', linear: 'Linear', notion: 'Notion' };
        const p = saved.issue.provider;
        await writeSettingEvent({ db, schema }, accountId, workspaceId, 'tracker', p == null ? 'Issue tracker switched off' : `Issue tracker set to ${words[p]} (team config)`);
      }
      const { kickTrackerSync } = await import('../tracker/worker.js');
      void kickTrackerSync(tctx, accountId);
    });
  }

  if (c.related_repos != null && Object.keys(c.related_repos).length > 0) {
    await step('Related repositories', async () => {
      const byName = await workspaceRepoIdsByName(accountId, workspaceId);
      const pairs = (await getRelatedRepoPairs(accountId, workspaceId)) ?? [];
      const have = new Map<number, Set<number>>();
      const add = (a: number, b: number) => {
        const s = have.get(a) ?? new Set<number>();
        s.add(b);
        have.set(a, s);
      };
      for (const p of pairs) {
        add(p.repoId, p.relatedRepoId);
        add(p.relatedRepoId, p.repoId);
      }
      for (const [repo, list] of Object.entries(c.related_repos ?? {})) {
        const id = byName.get(repo);
        if (id == null) continue;
        const ids = new Set(have.get(id) ?? []);
        for (const other of list) {
          const oid = byName.get(other);
          if (oid != null) ids.add(oid);
        }
        const next = [...ids].slice(0, TEAM_CONFIG_MAX_RELATED_PER_REPO);
        await setRelatedRepos(accountId, workspaceId, id, next);
        for (const o of next) add(o, id);
        have.set(id, new Set(next));
      }
    });
  }

  const rp = c.reporting;
  if (rp != null) {
    if (rp.working_hours != null || rp.wait_budgets != null) {
      await step('Working hours', async () => {
        const row = (
          await db
            .select({ flowSettings: schema.workspaces.flowSettings })
            .from(schema.workspaces)
            .where(and(eq(schema.workspaces.id, workspaceId), eq(schema.workspaces.accountId, accountId)))
            .limit(1)
            .execute()
        )[0];
        const next: FlowSettings = { ...(row?.flowSettings ?? {}) };
        const wh = rp.working_hours;
        if (wh?.time_zone != null) next.timeZone = wh.time_zone;
        if (wh?.days != null) next.days = [...wh.days];
        if (wh?.start != null && wh.end != null) {
          next.startMinute = clockMinutes(wh.start);
          next.endMinute = clockMinutes(wh.end);
        }
        for (const [k, b] of Object.entries(rp.wait_budgets ?? {})) {
          const m = TEAM_CONFIG_BUDGETS[k];
          if (m == null) continue;
          next.budgets = { ...(next.budgets ?? {}), [m]: { ...(next.budgets?.[m] ?? {}), ...b } };
        }
        const problem = validateFlowSettings(next);
        if (problem != null) {
          out.problems.push(`Working hours: ${problem}`);
          return;
        }
        await setWorkspaceFlowSettings(accountId, workspaceId, next);
      });
    }
    if (rp.chronology != null) {
      await step('The Chronology view', async () => {
        await setWorkspaceFlowView(accountId, workspaceId, rp.chronology ?? null);
      });
    }
    if (rp.sprint != null || rp.comparison != null || rp.hourly_cost_usd !== undefined) {
      await step('Sprint and cost settings', async () => {
        const platform = teamConfigPlatformSettings();
        if (platform == null) {
          out.problems.push('Sprint, comparison and hourly cost settings are not available on this copy.');
          return;
        }
        const patch: WorkspaceProSettingsUpdate = {};
        if (rp.sprint != null) {
          const cur = await platform.read(accountId, workspaceId);
          patch.sprint = {
            cadenceDays: rp.sprint.cadence_days !== undefined ? rp.sprint.cadence_days : cur.cadenceDays,
            startDate: rp.sprint.start_date !== undefined ? rp.sprint.start_date : cur.startDate,
          };
        }
        if (rp.comparison != null) patch.comparisonMode = rp.comparison;
        if (rp.hourly_cost_usd !== undefined) patch.hourlyCostUsd = rp.hourly_cost_usd;
        await platform.write(accountId, workspaceId, patch);
      });
    }
  }

  for (const host of c.sandbox?.allowed_hosts ?? []) {
    await step(`Sandbox host ${host}`, async () => {
      const r = await addSandboxAllowedHost(accountId, workspaceId, host);
      if (!r.ok) out.problems.push(`Sandbox host ${host}: ${r.reason}`);
    });
  }

  const rd = c.reference_docs;
  if (rd != null) {
    await step('Reference docs', async () => {
      const { writeDocsInReview, listDocRows } = await import('../reference-docs/store.js');
      if (rd.in_review != null) await writeDocsInReview(accountId, workspaceId, rd.in_review);
      if ((rd.urls ?? []).length === 0) return;
      const { AGENTIC_AI_ENABLED } = await import('../review/claude-review/manager.js');
      if (!AGENTIC_AI_ENABLED || ctx.llm.detectAuth('docs_build').status === 'none') {
        out.problems.push('Reference docs were not added: AI is not set up on this copy.');
        return;
      }
      const { checkPageUrl } = await import('../reference-docs/url-fetch.js');
      const { insertWithSlug, titleFromUrl, MAX_DOCS_PER_WORKSPACE } = await import('../reference-docs/routes.js');
      const { enqueueBuild } = await import('../reference-docs/manager.js');
      const rows = await listDocRows(accountId, workspaceId);
      const have = new Set(rows.map((r) => r.sourceUrl).filter((u): u is string => u != null));
      let count = rows.length;
      for (const raw of rd.urls ?? []) {
        let url: URL;
        try {
          url = checkPageUrl(raw);
        } catch {
          out.problems.push(`Reference doc ${raw} is not an address Ensemble reads.`);
          continue;
        }
        if (have.has(url.href)) continue;
        if (count >= MAX_DOCS_PER_WORKSPACE) {
          out.problems.push(`Reference docs: the library is full (${MAX_DOCS_PER_WORKSPACE}).`);
          break;
        }
        const row = await insertWithSlug({
          accountId,
          workspaceId,
          title: titleFromUrl(url),
          sourceKind: 'url',
          sourceName: url.href,
          sourceUrl: url.href,
          byteSize: 0,
          pageCount: null,
          crawl: null,
        });
        enqueueBuild(ctx, accountId, workspaceId, row.id);
        have.add(url.href);
        count += 1;
      }
    });
  }

  if (c.bots != null && Object.keys(c.bots).length > 0) {
    await step('Bots', async () => {
      out.waiting.push(...(await applyTeamConfigBots(accountId, workspaceId, c.bots ?? {})));
    });
  }
  out.waiting = [...new Set(out.waiting)].sort();
  return out;
}

/**
 * The bots' classifications and prices. Returns the logins not seen in this workspace yet (no row and no
 * footprint): they are tried again as repositories load.
 */
export async function applyTeamConfigBots(accountId: number, workspaceId: number, bots: Record<string, TeamConfigBot>): Promise<string[]> {
  const logins = Object.keys(bots);
  if (logins.length === 0) return [];
  // GitHub logins are case-insensitive; the table keeps GitHub's spelling.
  const users = await db
    .select({ id: schema.users.id, login: schema.users.githubLogin })
    .from(schema.users)
    .where(inArray(sql`lower(${schema.users.githubLogin})`, logins))
    .execute();
  const byLogin = new Map(users.map((u) => [u.login.toLowerCase(), u.id]));
  const waiting: string[] = [];
  for (const [login, bot] of Object.entries(bots)) {
    const userId = byLogin.get(login);
    if (userId == null) {
      waiting.push(login);
      continue;
    }
    const patch = defined({ automated: bot.automated, role: bot.role, kind: bot.kind as never, label: bot.label });
    let ok = true;
    if (Object.keys(patch).length > 0) ok = (await setWorkspaceReviewer(accountId, userId, { workspaceId, ...patch })) != null;
    if (ok && (bot.monthly_usd !== undefined || bot.cost_model != null)) {
      const cur = (
        await db
          .select({ cents: schema.workspaceReviewers.monthlyCents })
          .from(schema.workspaceReviewers)
          .where(
            and(
              eq(schema.workspaceReviewers.accountId, accountId),
              eq(schema.workspaceReviewers.workspaceId, workspaceId),
              eq(schema.workspaceReviewers.authorUserId, userId),
            ),
          )
          .limit(1)
          .execute()
      )[0];
      const usd = bot.monthly_usd !== undefined ? bot.monthly_usd : cur?.cents == null ? null : cur.cents / 100;
      ok = (await setReviewerCost(accountId, userId, workspaceId, usd, bot.cost_model)) != null;
    }
    if (!ok) waiting.push(login);
  }
  return waiting;
}

// ── The export ───────────────────────────────────────────────────────────────────────────────────

/** The workspace as a team config (everything shareable; never a token or anything personal). Null when the
 *  workspace is not this account's. */
export async function readTeamConfigOfWorkspace(ctx: AgentContext, accountId: number, workspaceId: number): Promise<TeamConfig | null> {
  const ws = (
    await db
      .select({ name: schema.workspaces.name, flowSettings: schema.workspaces.flowSettings })
      .from(schema.workspaces)
      .where(and(eq(schema.workspaces.id, workspaceId), eq(schema.workspaces.accountId, accountId)))
      .limit(1)
      .execute()
  )[0];
  if (ws == null) return null;
  const auto = await readWorkspaceAutoReview(ctx, accountId, workspaceId);
  if (auto == null) return null;

  const repos: Record<string, TeamConfigRepoMode> = {};
  const homeRows = await db
    .select({ owner: schema.repos.owner, name: schema.repos.name, mode: schema.workspaceRepos.mode })
    .from(schema.workspaceRepos)
    .innerJoin(schema.repos, and(eq(schema.repos.id, schema.workspaceRepos.repoId), eq(schema.repos.accountId, accountId)))
    .where(and(eq(schema.workspaceRepos.accountId, accountId), eq(schema.workspaceRepos.workspaceId, workspaceId)))
    .execute();
  const extraRows = await db
    .select({ owner: schema.repos.owner, name: schema.repos.name })
    .from(schema.workspaceExternalRepos)
    .innerJoin(schema.repos, and(eq(schema.repos.id, schema.workspaceExternalRepos.repoId), eq(schema.repos.accountId, accountId)))
    .where(and(eq(schema.workspaceExternalRepos.accountId, accountId), eq(schema.workspaceExternalRepos.workspaceId, workspaceId)))
    .execute();
  for (const r of homeRows) repos[`${r.owner}/${r.name}`.toLowerCase()] = r.mode === 'external' ? 'external' : 'watched';
  for (const r of extraRows) repos[`${r.owner}/${r.name}`.toLowerCase()] = 'external';

  const appKey = <K extends string>(map: Record<string, K>, v: Record<K, boolean>) =>
    Object.fromEntries(Object.entries(map).map(([file, app]) => [file, v[app]]));
  const c: TeamConfig = {
    version: 2,
    workspace: { name: ws.name, repos },
    auto_review: {
      enabled: auto.enabled,
      auto_fix: auto.autoFixEnabled,
      diagrams: auto.autoDiagramsEnabled,
      story_checks_all_repos: auto.storyCheckAllRepos ?? false,
    },
    auto_post: {
      enabled: auto.autoPost.enabled,
      scope: auto.autoPost.scope,
      kinds: appKey(TEAM_CONFIG_POST_KINDS, auto.autoPost.kinds),
      auto_verdict: auto.autoPost.autoVerdict,
      resolve_own_threads: auto.autoPost.resolveOwnPrs,
      approve_impact: { ...auto.autoPost.approveImpact },
      approve_leftovers: auto.autoPost.approveLeftovers,
    },
    auto_fix: { include: appKey(TEAM_CONFIG_FIX_INCLUDE, auto.autoFix.include), auto_push: auto.autoFix.autoPush },
  };
  if (auto.reviewEffort != null) c.review = { effort: auto.reviewEffort as AiEffort };

  const deps = await getDependencyAutomation(accountId, workspaceId);
  if (deps != null) {
    const s = deps.settings;
    c.dependencies = {
      auto_merge: s.autoMerge,
      auto_approve: s.autoApprove,
      resolve_conflicts: s.autoResolveConflicts,
      ai_fix: s.autoFix,
      max_level: s.policy.maxLevel,
      security_only: s.policy.securityOnly,
      ecosystems: s.policy.ecosystems == null ? null : [...s.policy.ecosystems].sort(),
      trusted_bots: deps.bots.filter((b) => b.trusted).map((b) => b.login.toLowerCase()).sort(),
    };
  }

  const { trackerContext } = await import('../tracker/runtime.js');
  const { readWorkspaceTracker } = await import('../tracker/settings.js');
  const tracker = (await readWorkspaceTracker(trackerContext(), accountId, workspaceId)).issue;
  if (tracker.provider != null) {
    c.tracker = {
      kind: tracker.provider,
      ...(tracker.baseUrl != null ? { site: tracker.baseUrl } : {}),
      ...(tracker.projectKeys.length > 0 ? { project_keys: [...tracker.projectKeys] } : {}),
      match_scope: tracker.matchScope,
    };
  }

  const related = await relatedReposOf(accountId, workspaceId);
  if (Object.keys(related).length > 0) c.related_repos = related;

  const fs = ws.flowSettings ?? {};
  const reporting: NonNullable<TeamConfig['reporting']> = {};
  const wh: NonNullable<NonNullable<TeamConfig['reporting']>['working_hours']> = {};
  if (fs.timeZone != null) wh.time_zone = fs.timeZone;
  if (fs.days != null) wh.days = [...fs.days];
  if (fs.startMinute != null && fs.endMinute != null) {
    wh.start = minutesClock(fs.startMinute);
    wh.end = minutesClock(fs.endMinute);
  }
  if (Object.keys(wh).length > 0) reporting.working_hours = wh;
  const budgets: Record<string, { good?: number; ok?: number }> = {};
  for (const [file, m] of Object.entries(TEAM_CONFIG_BUDGETS)) {
    const b = fs.budgets?.[m];
    if (b != null && (b.good != null || b.ok != null)) budgets[file] = defined({ good: b.good, ok: b.ok });
  }
  if (Object.keys(budgets).length > 0) reporting.wait_budgets = budgets;
  reporting.chronology = await getWorkspaceFlowView(accountId, workspaceId);
  const platform = teamConfigPlatformSettings();
  if (platform != null) {
    const p = await platform.read(accountId, workspaceId);
    // The store answers a full ISO timestamp (the anchor is kept as UTC midnight); the file holds the bare
    // date, the only form the reader accepts as written.
    if (p.cadenceDays != null || p.startDate != null) reporting.sprint = { cadence_days: p.cadenceDays, start_date: p.startDate == null ? null : p.startDate.slice(0, 10) };
    reporting.comparison = p.comparisonMode;
    if (p.hourlyCostUsd != null) reporting.hourly_cost_usd = p.hourlyCostUsd;
  }
  c.reporting = reporting;

  const hosts = await listSandboxAllowedHosts(accountId, workspaceId);
  if (hosts.length > 0) c.sandbox = { allowed_hosts: [...hosts].map((h) => h.toLowerCase()).sort() };

  const { readDocsInReview, listDocRows } = await import('../reference-docs/store.js');
  const urls = (await listDocRows(accountId, workspaceId)).filter((r) => r.sourceKind === 'url' && r.sourceUrl != null).map((r) => r.sourceUrl as string);
  c.reference_docs = { in_review: await readDocsInReview(accountId, workspaceId), ...(urls.length > 0 ? { urls: [...new Set(urls)] } : {}) };

  // Bots a person classified or priced (the detected ones need no config).
  const botRows = await db
    .select({
      login: schema.users.githubLogin,
      automated: schema.workspaceReviewers.automated,
      role: schema.workspaceReviewers.role,
      source: schema.workspaceReviewers.source,
      kind: schema.workspaceReviewers.kind,
      label: schema.workspaceReviewers.label,
      identitySource: schema.workspaceReviewers.identitySource,
      cents: schema.workspaceReviewers.monthlyCents,
      costModel: schema.workspaceReviewers.costModel,
    })
    .from(schema.workspaceReviewers)
    .innerJoin(schema.users, eq(schema.users.id, schema.workspaceReviewers.authorUserId))
    .where(and(eq(schema.workspaceReviewers.accountId, accountId), eq(schema.workspaceReviewers.workspaceId, workspaceId)))
    .execute();
  const bots: Record<string, TeamConfigBot> = {};
  for (const b of botRows) {
    const judged = b.source === 'manual';
    const named = b.identitySource === 'manual';
    if (!judged && !named && b.cents == null) continue;
    const bot: TeamConfigBot = {};
    if (judged) {
      bot.automated = b.automated;
      bot.role = b.role as TeamConfigBot['role'];
    }
    if (named) {
      bot.kind = b.kind;
      bot.label = b.label;
    }
    if (b.cents != null) {
      bot.monthly_usd = b.cents / 100;
      bot.cost_model = b.costModel;
    }
    bots[b.login.toLowerCase()] = bot;
  }
  if (Object.keys(bots).length > 0) c.bots = bots;
  return c;
}

/** The workspace's relations as `owner/repo` (lower-cased) → sorted list, both directions. */
async function relatedReposOf(accountId: number, workspaceId: number): Promise<Record<string, string[]>> {
  const pairs = (await getRelatedRepoPairs(accountId, workspaceId)) ?? [];
  if (pairs.length === 0) return {};
  const ids = [...new Set(pairs.flatMap((p) => [p.repoId, p.relatedRepoId]))];
  const rows = await db
    .select({ id: schema.repos.id, owner: schema.repos.owner, name: schema.repos.name })
    .from(schema.repos)
    .where(and(eq(schema.repos.accountId, accountId), inArray(schema.repos.id, ids)))
    .execute();
  const name = new Map(rows.map((r) => [r.id, `${r.owner}/${r.name}`.toLowerCase()]));
  const out: Record<string, string[]> = {};
  const add = (a: string, b: string) => {
    out[a] = [...new Set([...(out[a] ?? []), b])].sort();
  };
  for (const p of pairs) {
    const a = name.get(p.repoId);
    const b = name.get(p.relatedRepoId);
    if (a == null || b == null) continue;
    add(a, b);
    add(b, a);
  }
  // Export each pair once, under the alphabetically first repo.
  const once: Record<string, string[]> = {};
  for (const k of Object.keys(out).sort()) {
    const list = (out[k] ?? []).filter((o) => o > k);
    if (list.length > 0) once[k] = list;
  }
  return once;
}
