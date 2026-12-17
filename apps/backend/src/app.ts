import Fastify, { LogController, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { config, intFromEnv, serverServesSpa, spaPublicDir } from './config.js';
import { registerErrorHandler } from './api/plugins/error-handler.js';
import { registerAccountContext } from './api/plugins/auth.js';
import {
  corsOriginDelegate,
  registerCrossOriginGuard,
  registerHostGuard,
  registerSecurityHeaders,
} from './api/plugins/security.js';
import { registerRateLimit } from './api/plugins/rate-limit.js';
import { healthRoutes } from './api/routes/health.js';
import { aiRuntimeRoutes } from './api/routes/ai-runtime.js';
import { aiCodexRoutes } from './api/routes/ai-codex.js';
import { aiBudgetRoutes } from './api/routes/ai-budget.js';
import { storageRoutes } from './api/routes/storage.js';
import { licenceRoutes } from './api/routes/licence.js';
import { teamConfigRoutes } from './api/routes/team-config.js';
import { aiProviderRoutes } from './api/routes/ai-provider.js';
import { mlRuntimeRoutes } from './api/routes/ml-runtime.js';
import { registerAgenticRoutes } from './review/agentic.js';
import { registerTracker } from './tracker/index.js';
import { registerSonar } from './sonar/index.js';
import { registerFigma } from './figma/index.js';
import { repoRoutes } from './api/routes/repos.js';
import { repoCodeRoutes } from './api/routes/repo-code.js';
import { workspaceRoutes } from './api/routes/workspaces.js';
import { releaseRoutes } from './api/routes/releases.js';
import { sandboxSettingsRoutes } from './api/routes/sandbox-settings.js';
import { userRoutes } from './api/routes/users.js';
import { timelineRoutes } from './api/routes/timeline.js';
import { prRoutes } from './api/routes/prs.js';
import { prRefRoutes } from './api/routes/pr-refs.js';
import { prTabSummaryRoutes } from './api/routes/pr-tab-summaries.js';
import { conflictRoutes } from './api/routes/conflicts.js';
import { threadRoutes } from './api/routes/threads.js';
import { meRoutes } from './api/routes/me.js';
import { openPrsRoutes } from './api/routes/open-prs.js';
import { mergersRoutes } from './api/routes/mergers.js';
import { insightsRoutes } from './api/routes/insights.js';
import { aiUsageReportRoutes } from './api/routes/ai-usage-report.js';
import { adoptionReportRoutes } from './api/routes/adoption-report.js';
import { activityRoutes } from './api/routes/activity.js';
import { searchRoutes } from './api/routes/search.js';
import { dailyBriefRoutes } from './api/routes/daily-brief.js';
import { dependencyMergeRoutes } from './api/routes/dependency-merge.js';
import { flowRoutes } from './api/routes/flow.js';
import { sprintStoriesRoutes } from './api/routes/sprint-stories.js';
import { criterionConfirmationRoutes } from './api/routes/criterion-confirmations.js';
import { botTriageRoutes } from './api/routes/bot-triage.js';
import { mlLabelRoutes } from './api/routes/ml-labels.js';
import { pushSummaryRoutes } from './api/routes/push-summaries.js';
import { reactionRoutes } from './api/routes/reactions.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // In production (the installed CLI) the per-request "incoming request" /
    // "request completed" lines are pure noise in the user's terminal — silence
    // them while keeping startup + error logs. Dev keeps them for debugging.
    //
    // Via `logController` rather than the top-level `disableRequestLogging`, which
    // Fastify 5.10 deprecated (FSTDEP023) and removes in 6 — the top-level form logs
    // a warning on every boot, which for a CLI users run in their own terminal is
    // exactly the noise this option exists to suppress.
    logController: new LogController({
      disableRequestLogging: process.env.NODE_ENV === 'production',
    }),
    // No proxy sits in front of a local server, so X-Forwarded-For is never trusted (it
    // would let any client choose its own rate-limit key).
    trustProxy: false,
    // Cap request bodies. Fastify's default is already 1 MiB; pinning it here makes
    // it an explicit, reviewable decision rather than a framework default, and
    // 256 KiB is well above the largest legitimate body (a review draft, a settings
    // object) while shrinking the memory a flood can pin.
    bodyLimit: intFromEnv('BODY_LIMIT_BYTES', 256 * 1024),
    // Refuse a request whose headers never finish arriving (slowloris) and one whose
    // body stalls mid-stream. Fastify/Node default both to effectively unbounded.
    requestTimeout: intFromEnv('REQUEST_TIMEOUT_MS', 60_000),
    // A route param is an id or a short slug; 200 chars is generous. The default is
    // 100 but applies per-param, and a long param is a cheap way to stress a router.
    // Under `routerOptions` because the top-level `maxParamLength` is deprecated in
    // Fastify 5 (FSTDEP022) and removed in 6 — setting it at the top level logs a
    // warning on every boot.
    routerOptions: { maxParamLength: 200 },
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      // Redaction is load-bearing, not cosmetic. An `err` from a failed HTTP call can
      // carry the outgoing request headers — including `Authorization: token gho_…`
      // for GitHub and `x-api-key: sk-ant-…` for Anthropic — and pino serializes error
      // objects deeply. Every path below is a place a credential has been observed to
      // hide in a serialized error or request. `censor` keeps the shape so a redacted
      // log line is still diagnosable.
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          'err.config.headers',
          'err.request.headers',
          'err.response.headers',
          'err.headers',
          'headers.authorization',
          'headers.cookie',
          '*.access_token',
          '*.accessToken',
          '*.client_secret',
          '*.clientSecret',
          '*.apiKey',
          '*.api_key',
          '*.token',
          '*.password',
          '*.secret',
        ],
        censor: '[redacted]',
      },
      transport:
        process.env.NODE_ENV === 'production'
          ? undefined
          : { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } },
    },
  });

  // Security response headers (CSP per surface, nosniff, frame-deny, referrer,
  // permissions). Registered FIRST so the headers ride on every response, including
  // redirects, the 404/error bodies and the static assets. See api/plugins/security.ts.
  registerSecurityHeaders(app);

  // Reject a request whose Host header isn't loopback. The server binds
  // 127.0.0.1, so nothing on the network can reach it — but a DNS-rebinding attack
  // makes an attacker-controlled hostname resolve there, at which point their page
  // becomes same-origin and every origin check above stops helping. A rebound request
  // still carries the attacker's Host, so this catches it. Stands down if the operator
  // has deliberately bound a non-loopback HOST.
  registerHostGuard(app);

  // CORS: an allowlist of LOOPBACK origins on any port (dev 5173, the demo stack 5273, the
  // packaged CLI on its own port) — previously this was `origin: true`, which reflected ANY
  // origin. Combined with there being no auth at all (every request resolves to the single local
  // account), that let any page the developer happened to have open read their whole synced
  // GitHub dataset with a cross-origin fetch. See security.ts.
  await app.register(cors, { origin: corsOriginDelegate, credentials: false });

  // Reject state-changing /api calls that arrive from a foreign origin. NOT redundant
  // with CORS: CORS only decides whether the attacker's page may READ the response —
  // a simple cross-origin POST is still delivered and still executes. It is the only thing
  // standing between a drive-by page and an authenticated write.
  registerCrossOriginGuard(app);

  // Attach `request.account` to every request (the local account). Must run after CORS and
  // before the route registrations so every handler can read `request.account` / accountIdOf().
  registerAccountContext(app);

  // Rate limiting. AFTER registerAccountContext so buckets key on the account id (the
  // thing that actually spends money) rather than an IP. Caps the AI-generation,
  // GitHub-write, sync and search routes — each of which already has a per-run cost
  // ceiling, but none of which was bounded in FREQUENCY until now. See
  // api/plugins/rate-limit.ts.
  registerRateLimit(app);

  // Single-process production mode: serve the built SPA (under /app) when the bundled assets
  // exist next to the compiled server (release/dist → release/public). In dev there is no
  // sibling public dir, so this no-ops and Vite serves the UI by proxying /api back to this
  // server — dev stays unchanged.
  // ⚠ `serverServesSpa` COMES FROM config.ts, NOT AN INLINE existsSync: it also decides
  // `config.appWebUrl` — whether a deep link handed to a PERSON may point at this origin at all —
  // so the two answers must be the same answer.
  if (serverServesSpa) {
    // SPA built with base '/app/', so its assets live under /app/.
    await app.register(fastifyStatic, {
      root: spaPublicDir,
      prefix: '/app/',
      wildcard: false,
    });
  }

  // The single not-found handler routes /app → SPA, / → /app, and unknown /api → JSON 404.
  registerErrorHandler(app, { serveSpa: serverServesSpa, publicDir: spaPublicDir });

  await app.register(healthRoutes);
  await app.register(repoRoutes);
  // A repo's Code tab (repo-code/browse.ts): its default branch, read from the clone cache. Core.
  await app.register(repoCodeRoutes);
  // Workspaces (CORE, always registered): THE ONE SCOPE. A workspace groups an account's repos and
  // a repo belongs to exactly one — so assignment is a MOVE and there is no "unassign" route.
  // Account-scoped, no AI, no GitHub calls.
  await app.register(workspaceRoutes);
  // The commercial licence: the offline key check and the reminder (licence/; DB only).
  await app.register(licenceRoutes);
  // The team config (docs/TEAM-CONFIG.md): a workspace defined by a GitHub file the reader links.
  await app.register(teamConfigRoutes);
  // Releases (CORE, docs/RELEASES.md): the per-workspace release + hotfix suffixes. DB only.
  await app.register(releaseRoutes);
  await app.register(userRoutes);
  await app.register(timelineRoutes);
  await app.register(prRoutes);
  await app.register(prRefRoutes);
  await app.register(prTabSummaryRoutes);
  // Merge-conflict resolver. Registered unconditionally.
  await app.register(conflictRoutes);
  await app.register(threadRoutes);
  await app.register(meRoutes);
  await app.register(openPrsRoutes);
  await app.register(mergersRoutes);
  await app.register(insightsRoutes);
  await app.register(activityRoutes);
  await app.register(searchRoutes);
  // The daily brief + cross-workspace roll-up (CORE, FREE, counts only — plan P3.1/P3.3). Pure
  // DB reads over the owning surfaces' own folds, TTL-cached; the Pro narration is the plugin's
  // synthesis seam, not this route.
  await app.register(dailyBriefRoutes);
  // Dependency auto-merge: Pending → Dependencies' "Merge or arm all" + the per-workspace setting.
  await app.register(dependencyMergeRoutes);
  // Chronology (no AI, no GitHub): evidence cells over the HUMAN lane — where review time goes, with sample floors and a
  // NAMED refusal for anything that cannot clear one. Every sentence it returns is templated in
  // db/pr-intervals.ts.
  await app.register(flowRoutes);
  // THIS SPRINT (its own rail line): the sprint GRAPH, the
  // drawer's ticket detail, candidate repos and the status layout — all DB only. "Check against
  // code" and "Ask Claude about this sprint" are agentic and register in `registerAgenticRoutes`; the
  // refresh route registers with the tracker (`registerTracker`). Nothing here writes to a tracker.
  await app.register(sprintStoriesRoutes);
  // "Confirmed by hand" on a story check's criterion (DB only; docs/API.md § Criterion confirmations).
  await app.register(criterionConfirmationRoutes);
  // Bot-triage platform (CORE code, always registered — but TWO tiers inside one file): free
  // detection/override + the governance list + confirm-gated bot-thread resolve; PAID (`botDepth`)
  // ROI analytics, the volume family and the seat prices. Account-scoped; no AI on either tier.
  await app.register(botTriageRoutes);
  // ML severity/category labels on bot text (CORE, FREE TIER, no AI, no GitHub). Registered
  // UNCONDITIONALLY: both routes are pure DB reads that answer honestly when no severity-api is
  // configured (empty labels / `enabled:false`), so nothing 404s on a deployment that has the
  // data but not the service. Generation is the background worker's job (sync/ml-enrichment.ts).
  await app.register(mlLabelRoutes);
  await app.register(pushSummaryRoutes);
  // Emoji reactions (CORE, free tier). Both routes are GitHub-LIVE and store nothing: the
  // batched lookup turns a screenful of comments into one GraphQL call, the toggle returns the
  // authoritative post-write groups. Registered in both modes; their rate-limit tiers are
  // spelled out explicitly in api/plugins/rate-limit.ts.
  await app.register(reactionRoutes);
  // "Set up AI" — the one-time AI runtime download (ai/runtime.ts). Not registered under
  // LIMN_AI_DISABLED.
  if (config.aiEnabled) await app.register(aiRuntimeRoutes);
  // The Codex sign-in for Limn's own Codex home (docs/CODEX-PLAN.md § 6). Same gate: local, AI on.
  if (config.aiEnabled) await app.register(aiCodexRoutes);
  // The Claude spend budget (ai/budget.ts): GET/PUT /api/ai/budget. Not registered under
  // LIMN_AI_DISABLED.
  if (config.aiEnabled) await app.register(aiBudgetRoutes);
  // Reports → AI usage: the ledger read back (DB only).
  if (config.aiEnabled) await app.register(aiUsageReportRoutes);
  // Reports → Download report: the AI adoption report's figures (DB only). ALWAYS registered, AI off
  // too; its commentary route is agentic (review/adoption-report/routes.ts).
  await app.register(adoptionReportRoutes);
  // The AI provider choice (Settings → AI): PUT /api/ai/provider. Same gate.
  if (config.aiEnabled) await app.register(aiProviderRoutes);
  // Settings → AI → Disk space: the clone cache and its per-run checkouts (review/worktree-gc.ts).
  // Same gate — the checkouts are the agentic runs'.
  if (config.aiEnabled) await app.register(storageRoutes);
  // Settings → Workspace → Sandbox and its folder / memory check (docs/SANDBOX.md § The workspace
  // mirror). Same gate: a workspace session is an agentic feature.
  if (config.aiEnabled) await app.register(sandboxSettingsRoutes);
  // "Set up" for local bot-comment scoring (ml/runtime.ts). Not registered under LIMN_ML_DISABLED.
  if (config.mlLocalEnabled) await app.register(mlRuntimeRoutes);
  // The agentic features — Claude Review (+ chat, follow-up, ticket check, auto review) and AI
  // Fix's fixer. `registerAgenticRoutes` registers NOTHING under LIMN_AI_DISABLED.
  // review/agentic.ts.
  registerAgenticRoutes(app);
  // THE ISSUE TRACKER (docs/TRACKERS.md): the workspace's
  // tracker settings, the stored-ticket routes behind the PR pane's story panel, the Open PRs ticket
  // row and stacks. Unconditional: no capability, no plugin.
  registerTracker(app);
  // SONARCLOUD (CORE, FREE; docs/SONARCLOUD.md): the workspace's SonarCloud settings + connection
  // check, a PR's stored snapshot, a refresh, and the one PR comment.
  registerSonar(app);
  registerFigma(app);

  return app;
}
