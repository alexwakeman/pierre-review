// Rate-limit unit tests: the TIER CLASSIFICATION (which bucket a route lands in) and the
// fixed-window counter. Classification is the part most likely to rot — a new expensive route
// silently falling into the generous `read` tier is exactly the failure this file exists to
// catch, and it is invisible at runtime until a bill arrives.
import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../config.js';
import { __testing } from './rate-limit.js';

const { TIERS, tierFor, consume, buckets } = __testing;

/** The tier NAMES a (method, path) resolves to, in order. */
const tiers = (method: string, path: string): string[] =>
  tierFor(method, path).map((t) => t.name);

describe('tierFor — AI generation', () => {
  it('puts the Pro generators in the ai tier (minute AND hour windows)', () => {
    expect(tiers('POST', '/api/pro/sprint-report/refresh')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/prs/12/ai-fix')).toEqual(['ai', 'ai_hourly']);
    // AI Fix's workspace session: a boot, a turn, Start fix and Resume spend an agent run; the
    // teardown, an Allow click and the stream are reads.
    expect(tiers('POST', '/api/pro/prs/12/ai-fix/plan')).toEqual(['ai', 'ai_hourly']);
    // "Start now" (a press waiting behind the same ticket's fix) boots a sandbox and a build turn.
    expect(tiers('POST', '/api/pro/prs/12/ai-fix/start-now')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/message')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/plan/message')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/plan/approve')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/resume')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/discard')).toEqual(['read']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/plan/discard')).toEqual(['read']);
    expect(tiers('POST', '/api/pro/ai-fixes/7/network/allow')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/ai-fixes/7/session/stream')).toEqual(['read']);
    // "Run tests" is removed (a 404 for one release): the /api/pro/ GET catch-all.
    expect(tiers('GET', '/api/pro/prs/12/ai-fix/checks')).toEqual(['read']);
  });

  // Load-bearing: Claude Review kept its PRE-PLUGIN paths for frontend compatibility, so it does
  // NOT sit under /api/pro/. A classifier that only matched that prefix would leave the single
  // most expensive route in the product on the 600/min read tier.
  it('catches the Claude Review routes despite them not being under /api/pro/', () => {
    expect(tiers('POST', '/api/prs/42/claude-review')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/claude-reviews/7/post')).toEqual(['ai', 'ai_hourly']);
    // Post both (a Claude + Codex pair's one review): the same family, the same tier as Post review.
    expect(tiers('POST', '/api/claude-reviews/7/post-pair')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('PATCH', '/api/claude-findings/3')).toEqual(['ai', 'ai_hourly']);
  });

  // Claude Review chat: every POST is one billed agent turn; the GET only reads stored turns.
  it('bills a Claude Review chat question and reads its history cheaply', () => {
    expect(tiers('POST', '/api/claude-reviews/7/chat')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/claude-reviews/7/chat')).toEqual(['read']);
  });

  it('treats reads of stored AI results as cheap reads, not generation', () => {
    expect(tiers('GET', '/api/pro/insights')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/claude-review')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/claude-review/status')).toEqual(['read']);
    expect(tiers('GET', '/api/claude-reviews')).toEqual(['read']);
  });

  it('does not bill cancels or config writes as generation', () => {
    expect(tiers('POST', '/api/prs/42/claude-review/cancel')).toEqual(['read']);
    // (`PUT /api/claude-review/key` and `/budget` used to be asserted here. Both routes are
    // DELETED — the key is retired and the budget is the REVIEW_BUDGET_USD env var.)
    // The Open PRs column's batched latest-run read is a POST (a list of ids) but DB-only.
    expect(tiers('POST', '/api/claude-review/states')).toEqual(['read']);
    // …and only that exact path: a sibling POST under the family still bills.
    expect(tiers('POST', '/api/claude-review/states/x')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/claude-review/thread-judgements')).toEqual(['read']);
    expect(tiers('POST', '/api/claude-review/thread-judgements/x')).toEqual(['ai', 'ai_hourly']);
    // Check threads: the start spends an agent run; the status poll and the cancel do not.
    expect(tiers('POST', '/api/prs/42/claude-review/thread-check')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/prs/42/claude-review/thread-check')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/42/claude-review/thread-check/cancel')).toEqual(['read']);
    // The replies pass (review/claude-review/replies-check-routes.ts): the start spends AI, the cancel is a read.
    expect(tiers('POST', '/api/prs/42/claude-review/replies')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/prs/42/claude-review/replies/cancel')).toEqual(['read']);
    expect(tiers('PUT', '/api/pro/settings')).toEqual(['read']);
    // ⚠ AND EVERY SETTINGS WRITE BENEATH IT. The per-workspace sprint cadence is one DB upsert —
    // no model, no GitHub quota — but its path does not END in `/settings`, so the catch-all's
    // suffix heuristic would have parked it on the 20/min AI bucket. A settings write is a settings
    // write at every depth.
    expect(tiers('PUT', '/api/pro/settings/workspace')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/settings/workspace')).toEqual(['read']);
    // ...and the exemption must not leak past the settings family onto a real generation path.
    expect(tiers('POST', '/api/pro/synthesis')).toContain('ai');
  });
});

// The ticket review: one family, three costs. Only the start spends model money; the batched
// states read is a POST only because it carries a list; posting an item is one GitHub write.
describe('tierFor — team config', () => {
  it('puts the GitHub reads on search, the repo loads on sync and the rest on read', () => {
    expect(tierFor('POST', '/api/team-config/preview')).toEqual([TIERS.search, TIERS.read]);
    expect(tierFor('POST', '/api/team-config/check')).toEqual([TIERS.search, TIERS.read]);
    expect(tierFor('POST', '/api/team-config/apply')).toEqual([TIERS.sync]);
    expect(tierFor('POST', '/api/team-config/accept')).toEqual([TIERS.sync]);
    expect(tierFor('POST', '/api/team-config/retry')).toEqual([TIERS.sync]);
    expect(tierFor('POST', '/api/team-config/move')).toEqual([TIERS.read]);
    expect(tierFor('DELETE', '/api/team-config')).toEqual([TIERS.read]);
    expect(tierFor('GET', '/api/team-config')).toEqual([TIERS.read]);
    expect(tierFor('GET', '/api/team-config/export')).toEqual([TIERS.read]);
    expect(tierFor('POST', '/api/team-config/export/pr')).toEqual([TIERS.githubWrite]);
  });
});

describe('tierFor — ticket review', () => {
  it('bills only the start as AI generation', () => {
    expect(tiers('POST', '/api/ticket-reviews')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/ticket-reviews/states')).toEqual(['read']);
  });
  it('puts posting the story gaps on the GitHub-write bucket', () => {
    expect(tiers('POST', '/api/ticket-reviews/7/post')).toEqual(['github_write']);    // "Post reply" on a follow-up reply status: one thread reply, no model.
    expect(tiers('POST', '/api/claude-reviews/7/follow-up/12/reply')).toEqual(['github_write']);
    // "Mark resolved" on a PR-level follow-up item: one GitHub hide, no model.
    expect(tiers('POST', '/api/claude-reviews/7/follow-up/12/resolve')).toEqual(['github_write']);
  });
  it('puts the team-claim Clear (one commit-status write) on the GitHub-write bucket', () => {
    expect(tiers('POST', '/api/prs/7/claude-review/team-claim/clear')).toEqual(['github_write']);
    // …and only that exact path: a start is still AI generation.
    expect(tiers('POST', '/api/prs/7/claude-review')).toEqual(['ai', 'ai_hourly']);
  });
  it('keeps the PR-reference resolver on read (DB-only batch)', () => {
    expect(tiers('POST', '/api/prs/resolve')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/tab-summaries')).toEqual(['read']);
  });

  it('keeps every read on read', () => {
    expect(tiers('GET', '/api/ticket-reviews/7')).toEqual(['read']);
    expect(tiers('GET', '/api/ticket-reviews/7/stream')).toEqual(['read']);
    // "Confirmed by hand": DB only.
    expect(tiers('GET', '/api/ticket-reviews/7/confirmations')).toEqual(['read']);
    expect(tiers('POST', '/api/ticket-reviews/7/confirmations')).toEqual(['read']);
    expect(tiers('DELETE', '/api/ticket-reviews/7/confirmations/3')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/ticket-reviews')).toEqual(['read']);
  });
});

// IMPLEMENT STORY: a session boot and every agent turn on the AI pair, the two pushes on the GitHub write
// bucket, and every DB-only route DECIDED as `read` — a POST discard must never inherit `ai`, and a push
// must never sit on the 600/min blanket.
describe('tierFor — implement story', () => {
  it('bills a session start as AI generation', () => {
    expect(tiers('POST', '/api/story-builds')).toEqual(['ai', 'ai_hourly', 'github_write']);
    // The team claim: a live GitHub read, and Clear (one status).
    expect(tiers('GET', '/api/story-builds/claim')).toEqual(['pr_detail']);
    expect(tiers('POST', '/api/story-builds/claim/clear')).toEqual(['github_write']);
    // The removed plan/build routes are no longer billed (nothing answers them).
    expect(tiers('POST', '/api/story-builds/7/accept')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/repos/3/retry')).toEqual(['read']);
  });
  it('puts both pushes on the GitHub write bucket', () => {
    expect(tiers('POST', '/api/story-builds/7/repos/3/push')).toEqual(['github_write']);
    expect(tiers('POST', '/api/story-builds/7/push')).toEqual(['github_write']);
    // Plan first: one planned PR's push is a GitHub write; its diff is a read.
    expect(tiers('POST', '/api/story-builds/7/prs/4/push')).toEqual(['github_write']);
    expect(tiers('GET', '/api/story-builds/7/prs/4/diff')).toEqual(['read']);
  });
  it('keeps the DB-only routes on read', () => {
    expect(tiers('GET', '/api/story-builds')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/7')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/7/stream')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/7/repos/3/diff')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/discard')).toEqual(['read']);
    // The automatic push's switch is DB only (the push it arms runs on the host after a build turn).
    expect(tiers('POST', '/api/story-builds/7/auto-push')).toEqual(['read']);
    // Approve automatically (the switch) and the ticket step are DB only; the builds toast is a DB read.
    expect(tiers('POST', '/api/story-builds/7/auto-approve')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/ticket-review')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/how-to-test/seen')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/active')).toEqual(['read']);
    // HOTFIX: the bases are DB only; a hotfix build's push is the same github_write route.
    expect(tiers('GET', '/api/story-builds/hotfix-bases')).toEqual(['read']);
    // The review loop: Continue may start reviews, a fix turn and pushes; the rest are DB only.
    expect(tiers('POST', '/api/story-builds/7/loop/continue')).toEqual(['ai', 'ai_hourly', 'github_write']);
    expect(tiers('GET', '/api/story-builds/7/loop')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/loop/settings')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/loop/stop')).toEqual(['read']);
  });
  it('bills a workspace session turn, Start build and Resume as AI; Stop, Allow and the diff are read', async () => {
    expect(tiers('POST', '/api/story-builds/7/messages')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/story-builds/7/build')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/story-builds/7/resume')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/story-builds/7/interrupt')).toEqual(['read']);
    // Plan first: a Reply and Approve start a turn; Agree / Keep the story and the revision read are DB only.
    expect(tiers('POST', '/api/story-builds/7/plan/reply')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/story-builds/7/plan/approve')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/story-builds/7/plan/decisions')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/7/plan')).toEqual(['read']);
    expect(tiers('POST', '/api/story-builds/7/network/allow')).toEqual(['read']);
    expect(tiers('GET', '/api/story-builds/7/diff')).toEqual(['read']);
    // MUTATION: a near-miss path is not billed as a turn.
    expect(tiers('POST', '/api/story-builds/7/messages/x')).toEqual(['read']);
  });
  it('decides every shared session path', async () => {
    const { SANDBOX_SESSION_API, sandboxSessionPath } = await import('@pierre-review/shared');
    for (const route of Object.keys(SANDBOX_SESSION_API) as Array<keyof typeof SANDBOX_SESSION_API>) {
      const path = sandboxSessionPath(route, 7);
      expect(path.startsWith('/api/story-builds/7/')).toBe(true);
      expect(tiers(route === 'diff' ? 'GET' : 'POST', path).length).toBeGreaterThan(0);
    }
  });
  it('decides every shared plan path: the turns on AI, the rest on read', async () => {
    const { BUILD_PLAN_API, buildPlanPath } = await import('@pierre-review/shared');
    const want: Record<keyof typeof BUILD_PLAN_API, string[]> = { plan: ['read'], decisions: ['read'], reply: ['ai', 'ai_hourly'], approve: ['ai', 'ai_hourly'] };
    for (const route of Object.keys(BUILD_PLAN_API) as Array<keyof typeof BUILD_PLAN_API>) {
      expect(tiers(route === 'plan' ? 'GET' : 'POST', buildPlanPath(route, 7)), route).toEqual(want[route]);
    }
  });
  it('spells every shared route path into a decided tier', async () => {
    const { STORY_BUILD_API, storyBuildPath } = await import('@pierre-review/shared');
    for (const route of Object.keys(STORY_BUILD_API) as Array<keyof typeof STORY_BUILD_API>) {
      const path = storyBuildPath(route, { id: 7, repoId: 3, prId: 4, sha: 'a'.repeat(64) });
      expect(path, route).not.toMatch(/:/);
      expect(tiers('GET', path).length, route).toBeGreaterThan(0);
    }
  });
});

// The CI review: only the start spends model money (and reads the head's checks and logs); the
// batched states read is DB-only and a POST only because it carries a list.
describe('tierFor — local branch review', () => {
  it('bills the start as AI generation plus git work (the bundle intake and the base fetch from GitHub)', () => {
    expect(tiers('POST', '/api/local-reviews')).toEqual(['ai', 'ai_hourly', 'sync']);
  });
  it('keeps the reads, the long-poll and cancel on read', () => {
    expect(tiers('GET', '/api/local-reviews')).toEqual(['read']);
    expect(tiers('GET', '/api/local-reviews/12')).toEqual(['read']);
    expect(tiers('POST', '/api/local-reviews/12/cancel')).toEqual(['read']);
  });
  it('spells the path exactly: a look-alike gets nothing from it', () => {
    expect(tiers('POST', '/api/local-reviewsx')).toEqual(['read']);
  });
});

describe('tierFor — CI review', () => {
  it('bills only the start as AI generation', () => {
    expect(tiers('POST', '/api/ci-reviews')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/ci-reviews/states')).toEqual(['read']);
  });
  it('keeps every read on read', () => {
    expect(tiers('GET', '/api/ci-reviews/7')).toEqual(['read']);
    expect(tiers('GET', '/api/ci-reviews/7/stream')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/ci-review')).toEqual(['read']);
  });
});

// The Slack digest family: TWO paths under one prefix with OPPOSITE costs. The `/api/pro/`
// catch-all tiers on the VERB, so both are mutating and both would land on the 20/min AI bucket —
// right for exactly one of them.
describe('tierFor — Slack digest', () => {
  it('the per-workspace delivery config is a settings write, not generation', () => {
    // At most SLACK_TARGET_WORKSPACE_CAP upserts plus one delete on one small table. No model,
    // no GitHub. Its path does not sit under `/api/pro/settings/`, so without an explicit line it
    // would inherit the AI tier purely from where it lives.
    expect(tiers('PUT', '/api/pro/slack/target')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/slack/target')).toEqual(['read']);
    // DELETE is the off switch and costs exactly one row delete — same tier as the PUT, and
    // spelled here so the verb cannot quietly land on the /api/pro/ AI catch-all.
    expect(tiers('DELETE', '/api/pro/slack/target')).toEqual(['read']);
  });

  it('"Send test" stays on the AI tier — it runs the cron\'s billed path', () => {
    // NOT a probe: refreshSprintReport (a Haiku call unless the payload hash is unchanged), then
    // an outbound POST to a user-supplied host.
    expect(tiers('POST', '/api/pro/slack/test')).toEqual(['ai', 'ai_hourly']);
  });

  it('neither line swallows its siblings', () => {
    // Exact matches, never a `startsWith('/api/pro/slack')` — the near-miss failure this file has
    // already recorded three times.
    expect(tiers('POST', '/api/pro/synthesis')).toContain('ai');
    expect(tiers('PUT', '/api/pro/settings')).toEqual(['read']);
  });
});

// SonarCloud (sonar/routes.ts). Reading SonarCloud spends THEIR quota (`search`); the stored reads
// are DB-only (`read`); the one PR comment is a GitHub write.
describe('tierFor — SonarCloud', () => {
  it('each route is on its own tier, by exact verb + path', () => {
    expect(tiers('GET', '/api/prs/42/sonar')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/42/sonar/refresh')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/sonar/post')).toEqual(['github_write']);
    expect(tiers('POST', '/api/workspaces/3/sonar/check')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/sonar')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/sonar')).toEqual(['read']);
  });
  it('a near-miss is not swept in', () => {
    expect(tiers('GET', '/api/prs/42/sonar/refresh')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/sonar/posts')).not.toEqual(['github_write']);
    expect(tiers('GET', '/api/workspaces/3/sonar/check')).toEqual(['read']);
  });
});

// A build report's screenshot (coding/story-build/routes-build.ts): DB only.
describe('tierFor — a build screenshot', () => {
  it('is a read', () => {
    expect(tiers('GET', `/api/story-builds/7/shots/${'a'.repeat(64)}`)).toEqual(['read']);
    // Posting them to the ticket is a tracker write: the ticket update's tier.
    expect(tiers('POST', '/api/story-builds/7/screens/post')).toEqual(['search', 'read']);
  });
});

// Figma (figma/routes.ts): only "Test token" calls Figma; the setting itself is DB-only.
describe('tierFor — Figma', () => {
  it('Test token is search + read; the setting is read', () => {
    expect(tiers('POST', '/api/workspaces/3/figma/check')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/figma')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/figma')).toEqual(['read']);
    expect(tiers('GET', '/api/workspaces/3/figma/check')).toEqual(['read']);
  });
});

// Sequence diagrams (review/diagrams/routes.ts). Only the two Redraw POSTs start a model run.
describe('tierFor — sequence diagrams', () => {
  it('bills only the redraws as AI generation', () => {
    expect(tiers('POST', '/api/prs/42/sequence-diagrams/redraw')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/sequence-diagrams/story/redraw')).toEqual(['ai', 'ai_hourly']);
  });
  it('keeps the stored reads on read', () => {
    expect(tiers('GET', '/api/prs/42/sequence-diagrams')).toEqual(['read']);
    expect(tiers('GET', '/api/sequence-diagrams/story')).toEqual(['read']);
  });
  it('a near-miss is not swept in', () => {
    expect(tiers('GET', '/api/prs/42/sequence-diagrams/redraw')).not.toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/prs/42/sequence-diagram/redraw')).not.toEqual(['ai', 'ai_hourly']);
  });
});

// Reference docs (reference-docs/routes.ts). Only the upload, the URL add, a rebuild and a chat turn
// start a model run.
describe('tierFor — reference docs', () => {
  it('bills the builds and the chat as AI generation', () => {
    expect(tiers('POST', '/api/docs/upload')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/url')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/7/rebuild')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/chat')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/story-alignment')).toEqual(['ai', 'ai_hourly']);
  });
  it('keeps the stored reads and the housekeeping on read', () => {
    expect(tiers('GET', '/api/docs')).toEqual(['read']);
    expect(tiers('GET', '/api/docs/tree')).toEqual(['read']);
    expect(tiers('GET', '/api/docs/section')).toEqual(['read']);
    // The search box: DB only (the FTS5 index), no model, no GitHub.
    expect(tiers('GET', '/api/docs/search')).toEqual(['read']);
    expect(tiers('GET', '/api/docs/7/stream')).toEqual(['read']);
    expect(tiers('POST', '/api/docs/7/cancel')).toEqual(['read']);
    expect(tiers('DELETE', '/api/docs/7')).toEqual(['read']);
    expect(tiers('GET', '/api/docs/chats')).toEqual(['read']);
    expect(tiers('GET', '/api/docs/story-alignment')).toEqual(['read']);
    expect(tiers('DELETE', '/api/docs/chats/abcdef0123456789')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/docs-settings')).toEqual(['read']);
  });
  it('a near-miss is not swept in', () => {
    expect(tiers('GET', '/api/docs/upload')).not.toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/7/rebuilds')).not.toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docsx/chat')).not.toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/story-alignments')).not.toEqual(['ai', 'ai_hourly']);
  });
  // Wiki sources (reference-docs/wiki/routes.ts): the customer's Confluence quota.
  it('bills a wiki add and a refresh as a third-party read AND an AI run', () => {
    expect(tiers('POST', '/api/docs/wiki')).toEqual(['search', 'ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/7/refresh')).toEqual(['search', 'ai', 'ai_hourly']);
    expect(tiers('POST', '/api/workspaces/3/wiki-credentials/check')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/wiki-credentials')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/wiki-credentials')).toEqual(['read']);
  });
  it('a wiki near-miss is not swept in', () => {
    expect(tiers('GET', '/api/docs/wiki')).not.toContain('search');
    expect(tiers('POST', '/api/docs/7/refreshes')).not.toContain('search');
    expect(tiers('POST', '/api/docs/wikis')).not.toContain('search');
    expect(tiers('GET', '/api/workspaces/3/wiki-credentials/check')).not.toContain('search');
  });
  // The add-documents wizard: two counts (no model) and a GitHub folder add (GitHub + a build).
  it('bills the wizard counts as an upstream read and a GitHub add as a read AND an AI run', () => {
    expect(tiers('POST', '/api/docs/wiki/preflight')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/docs/github/preflight')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/docs/github')).toEqual(['search', 'ai', 'ai_hourly']);
    // The docs offers: Add reads GitHub and queues builds; "Not now" is DB only.
    expect(tiers('POST', '/api/docs/offers/add')).toEqual(['search', 'ai', 'ai_hourly']);
    expect(tiers('POST', '/api/docs/offers/dismiss')).toEqual(['read']);
    // The wizard's "From your repositories": GitHub tree reads, no model.
    expect(tiers('POST', '/api/docs/offers/check')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/docs/offers/checks')).not.toContain('search');
    expect(tiers('GET', '/api/docs/offers/check')).not.toContain('search');
    expect(tiers('POST', '/api/docs/offers/adds')).not.toContain('search');
  });
  it('a wizard near-miss is not swept in', () => {
    expect(tiers('GET', '/api/docs/github')).not.toContain('search');
    expect(tiers('POST', '/api/docs/github/preflights')).not.toContain('search');
    expect(tiers('POST', '/api/docs/githubs')).not.toContain('search');
    expect(tiers('POST', '/api/docs/wiki/preflight/x')).not.toContain('search');
  });
});

// The issue tracker (CORE since apiVersion 23). The routes that can read the CUSTOMER'S tracker
// (one outbound call each, up to a 10s wait) take `search`, not the blanket 600/min `read`.
describe('tierFor — the issue tracker', () => {
  it('the stored-ticket read, refresh and criteria-field write are on `search`, by exact verb + path', () => {
    expect(tiers('GET', '/api/prs/42/tracker-ticket')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/tracker-ticket/refresh')).toEqual(['search', 'read']);
    expect(tiers('PUT', '/api/prs/42/tracker-ticket/ac-field')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/tracker-ticket/resolve')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/prs/42/tracker-ticket/resolve')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/tracker-ticket/resolves')).not.toEqual(['search', 'read']);
    // The wrong verb, or a near-miss path, is not swept in.
    expect(tiers('GET', '/api/prs/42/tracker-ticket/refresh')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/tracker-ticket/ac-field')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/prs/42/tracker-ticket/refreshes')).not.toEqual(['search', 'read']);
    expect(tiers('GET', '/api/prs/42/tracker-ticket/extra')).not.toEqual(['search', 'read']);
  });

  it('the Open PRs ticket row kicks the worker (`search`); the merged panel is DB-only (`read`)', () => {
    expect(tiers('POST', '/api/ticket-links')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/ticket-links/x')).not.toEqual(['search', 'read']);
    expect(tiers('GET', '/api/ticket-merged-prs')).toEqual(['read']);
  });

  it('the workspace tracker: the PUT kicks the worker and the connection check calls Jira; the GET is a read', () => {
    expect(tiers('PUT', '/api/workspaces/3/tracker')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/tracker/jira-fields')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/tracker/linear-check')).toEqual(['search', 'read']);
    // A near-miss spelling is NOT the Linear check.
    expect(tiers('GET', '/api/workspaces/3/tracker/linear-checks')).toEqual(['read']);
    // The Notion mapping read calls Notion with the saved token.
    expect(tiers('GET', '/api/workspaces/3/tracker/notion-schema')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/tracker/notion-schemas')).toEqual(['read']);
    expect(tiers('GET', '/api/workspaces/3/tracker')).toEqual(['read']);
    // The copy kicks the worker with the copied token; the source list is a DB read.
    expect(tiers('POST', '/api/workspaces/3/tracker/copy')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/workspaces/3/tracker/copy-sources')).toEqual(['read']);
    expect(tiers('POST', '/api/workspaces/3/tracker/copys')).toEqual(['read']);
    // The rest of the workspace family is untouched.
    expect(tiers('PUT', '/api/workspaces/3/pending-mute')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/trackers')).toEqual(['read']);
  });

  it('"Run auto reviews now" spends model runs: ai + aiHourly; the auto-review GET/PUT stay reads', () => {
    expect(tiers('POST', '/api/workspaces/3/auto-review/sweep')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/workspaces/3/auto-review/sweep')).toEqual(['read']);
    expect(tiers('POST', '/api/workspaces/3/auto-review/sweeps')).toEqual(['read']);
    expect(tiers('GET', '/api/workspaces/3/auto-review')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/auto-review')).toEqual(['read']);
  });

  it('the ticket review family keeps its own tiers (the segment is not a prefix match)', () => {
    expect(tiers('GET', '/api/prs/42/ticket-reviews')).toEqual(['read']);
  });

  it('the retired plugin paths are not on `search` any more', () => {
    expect(tiers('GET', '/api/pro/jira/fields')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/pro/ticket-links')).not.toEqual(['search', 'read']);
  });
});

// Reports → Period reports is ONE route since 2026-11-08 (the stored family and month-to-date were
// removed with the AI write-up). It sits ABOVE the /api/pro/ catch-all, which tiers on the VERB
// alone and would park ≤ 24 scans on the 600/min blanket bucket.
describe('tierFor — period reports', () => {
  it('puts the period series on the search bucket, anchored on the exact path', () => {
    expect(tiers('GET', '/api/pro/insights/period-series')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/pro/insights/period-series')).not.toContain('ai');
    expect(tiers('GET', '/api/pro/insights/period-series-x')).toEqual(['read']);
  });

  it('does not sweep in the neighbouring insights routes', () => {
    expect(tiers('POST', '/api/pro/insights/sibling')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/pro/insights/sibling')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/insights')).toEqual(['read']);
  });
});

describe('tierFor — GitHub quota spenders', () => {
  it('throttles live repo search separately', () => {
    expect(tiers('GET', '/api/repos/search')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/repos/suggested')).toEqual(['search', 'read']);
  });

  // POST /api/me/large-pr-threshold — the large-PR flag's per-account threshold. One validated
  // UPDATE of one integer column: no GitHub, no model, no fold. `read` is the right bucket AND
  // the recorded decision, and the near-miss it guards against is the `/api/me` prefix, which
  // would also swallow a path like `/api/mention-candidates` (a deleted route; the shape stays).
  it('keeps the account settings write on read, without swallowing its neighbours', () => {
    expect(tiers('POST', '/api/me/large-pr-threshold')).toEqual(['read']);
    expect(tiers('POST', '/api/me/large-pr-threshold')).not.toContain('github_write');
    // The neighbours a loose prefix would have taken with it.
    expect(tiers('GET', '/api/mention-candidates')).toEqual(['read']);
  });

  // PUT /api/me/blast-radius-config — the blast-radius reading settings. Same shape and same
  // answer as its neighbour above: one validated UPDATE of one column, no GitHub and no model.
  // Recorded rather than inherited, and pinned here so a future reader can see it was DECIDED.
  it('keeps the blast-radius settings write on read', () => {
    expect(tiers('PUT', '/api/me/blast-radius-config')).toEqual(['read']);
    expect(tiers('PUT', '/api/me/blast-radius-config')).not.toContain('github_write');
    expect(tiers('PUT', '/api/me/blast-radius-config')).not.toContain('ai');
  });

  // PUT /api/me/my-turn-settings — the My Turn settings. The same decision as its two neighbours:
  // one validated UPDATE of one column, no GitHub and no model.
  it('keeps the My Turn settings write on read', () => {
    expect(tiers('PUT', '/api/me/my-turn-settings')).toEqual(['read']);
    expect(tiers('PUT', '/api/me/my-turn-settings')).not.toContain('github_write');
    expect(tiers('PUT', '/api/me/my-turn-settings')).not.toContain('ai');
  });

  // PUT /api/me/tool-switches — Settings → Features, AI and Bot comment analysis. One UPDATE; it downloads
  // nothing itself.
  it('keeps the tool switches write on read', () => {
    expect(tiers('PUT', '/api/me/tool-switches')).toEqual(['read']);
    expect(tiers('PUT', '/api/me/tool-switches')).not.toContain('ai');
  });

  // PUT /api/repos/:id/bot-scoring — switch a repo's bot comment scoring. One UPDATE.
  it('keeps the repo bot-scoring write on read', () => {
    expect(tiers('PUT', '/api/repos/12/bot-scoring')).toEqual(['read']);
    expect(tiers('PUT', '/api/repos/12/bot-scoring')).not.toContain('github_write');
    // GET /api/repos/:id/overview — the repo's panel: grouped counts, DB only.
    expect(tiers('GET', '/api/repos/12/overview')).toEqual(['read']);
  });

  // PUT /api/me/feature-settings — Settings → Features. DB-only, like its neighbours.
  it('keeps the Features settings write on read', () => {
    expect(tiers('PUT', '/api/me/feature-settings')).toEqual(['read']);
    expect(tiers('PUT', '/api/me/feature-settings')).not.toContain('github_write');
    expect(tiers('PUT', '/api/me/feature-settings')).not.toContain('ai');
  });

  // POST /api/me/review-suggestion/dismiss — Pending's one-time AI review card. DB-only.
  it('keeps the review suggestion dismissal on read', () => {
    expect(tiers('POST', '/api/me/review-suggestion/dismiss')).toEqual(['read']);
    expect(tiers('POST', '/api/me/review-suggestion/dismiss')).not.toContain('ai');
  });

  // GET /api/my-turn/pushed-since/:prId — a Pushed since card's expanded commit list. DB-only.
  it('keeps the Pushed since commit list on read', () => {
    expect(tiers('GET', '/api/my-turn/pushed-since/42')).toEqual(['read']);
    expect(tiers('GET', '/api/my-turn/pushed-since/42')).not.toContain('pr_detail');
    expect(tiers('GET', '/api/my-turn/pushed-since/42')).not.toContain('github_write');
  });

  // PUT / DELETE /api/my-turn/dismissals/:kind/:id — dismiss or bring back a My Turn entry. DB-only.
  it('keeps My Turn dismissals on read', () => {
    for (const m of ['PUT', 'DELETE']) {
      expect(tiers(m, '/api/my-turn/dismissals/pr/12')).toEqual(['read']);
      expect(tiers(m, '/api/my-turn/dismissals/repo/3')).toEqual(['read']);
    }
    expect(tiers('PUT', '/api/my-turn/dismissals/pr/12')).not.toContain('github_write');
  });

  // PUT /api/workspaces/:id/pending-mute — the Pending mute. One boolean UPDATE plus a bounded
  // delete/insert over `pending_muted_repos`, all inside the workspace's own membership: no
  // GitHub, no model. It takes `read` through the workspace-CRUD line, which is the DECIDED
  // answer for that whole family rather than the bottom-of-function fall-through — pinned here so
  // a later tightening of that prefix cannot silently drop this route somewhere else.
  // GET / PUT /api/workspaces/:id/related-repos[/:repoId] — related repos (db/related-repos.ts). A
  // read and a bounded delete/insert inside the workspace's membership: no GitHub, no model. The
  // review that USES the relation spends its own tier.
  it('puts related repos on the workspace-CRUD read tier', () => {
    expect(tiers('GET', '/api/workspaces/3/related-repos')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/related-repos/7')).toEqual(['read']);
  });

  it('puts the Pending mute on the workspace-CRUD read tier', () => {
    expect(tiers('PUT', '/api/workspaces/3/pending-mute')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/pending-mute')).not.toContain('github_write');
    // The sibling vocabulary a `startsWith('/api/workspace')` would have swallowed — the reason
    // that line is written as an exact match plus a `/`-terminated prefix.
    expect(tiers('GET', '/api/workspace-metrics')).toEqual(['read']);
  });

  // PUT /api/workspaces/:id/flow-settings — Chronology's working hours and budgets. One UPDATE of
  // one JSON column on the caller's own workspace row: no GitHub, no model, the same family and
  // the same decided tier as the Pending mute above.
  it('puts the Chronology working-hours settings on the workspace-CRUD read tier', () => {
    expect(tiers('PUT', '/api/workspaces/3/flow-settings')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/flow-settings')).not.toContain('github_write');
  });

  // Settings → Workspace → Sandbox (api/routes/sandbox-settings.ts). FOLLOWING THE TOKEN: the setting
  // is one row, the hosts one row each, and the check walks a local folder (bounded: depth, 20,000
  // folders, 5 s) and reads git config files as text — no git process, no GitHub, no model.
  it('puts the sandbox settings and the folder check on the workspace-CRUD read tier', () => {
    expect(tiers('GET', '/api/workspaces/3/sandbox')).toEqual(['read']);
    expect(tiers('PUT', '/api/workspaces/3/sandbox')).toEqual(['read']);
    expect(tiers('POST', '/api/workspaces/3/sandbox/check')).toEqual(['read']);
    expect(tiers('POST', '/api/workspaces/3/sandbox/allowed-hosts')).toEqual(['read']);
    expect(tiers('DELETE', '/api/workspaces/3/sandbox/allowed-hosts')).toEqual(['read']);
    // The runtime status (`docker version` + `info`, cached 10 s server-side): `read`, decided, EXACT.
    expect(tiers('GET', '/api/sandbox/runtime')).toEqual(['read']);
    // The running count and "Stop all" (local CLI processes on a click; no model, no GitHub): `read`, EXACT.
    expect(tiers('GET', '/api/sandbox/running')).toEqual(['read']);
    expect(tiers('POST', '/api/sandbox/stop-all')).toEqual(['read']);
  });

  // The ML label surface spends NO GitHub quota and NO Anthropic credit — the model is called
  // only by the background worker, and the per-PR badge index is two indexed reads, so it stays
  // on `read`. (GET /api/bot-severity — the expensive rollup this test used to separate it
  // from — was REMOVED on the C7 cut list.)
  it('keeps the cheap per-PR label index on read', () => {
    expect(tiers('GET', '/api/prs/42/ml-labels')).toEqual(['read']);
    // ...and the label index must NOT be swept into the GitHub-hydrating PR-detail bucket.
    expect(tiers('GET', '/api/prs/42/ml-labels')).not.toContain('pr_detail');
  });

  // The push summaries are stored text (docs/CLAUDE-REVIEW.md § Push summaries): one DB read.
  it('keeps the per-PR push summaries on read', () => {
    expect(tiers('GET', '/api/prs/42/push-summaries')).toEqual(['read']);
  });

  // GET /api/pro/bot-behaviour — the workspace behaviour rollup, MOVED from core's
  // /api/bot-behaviour behind the botDepth entitlement (plan P0.2). Every-bot heatmaps + trends +
  // anomalies + overlap + the ML fold per request — the same DB-heavy shape as the flagging/volume family —
  // so it must sit on the 60/min `search` bucket, NOT inherit the /api/pro/ catch-all's GET→read
  // branch (in core it sat on the blanket read fall-through; the move is where that got decided).
  it('puts the moved pro bot-behaviour rollup on the expensive bucket, not the pro GET default', () => {
    expect(tiers('GET', '/api/pro/bot-behaviour')).toEqual(['search', 'read']);
  });

  // GET /api/pro/bot-benchmark — the bundled peer-cohort artifact. It touches NO database, NO
  // GitHub and NO Anthropic, which makes "put it on the blanket read tier" the obvious wrong
  // answer: the cost is the RESPONSE BODY (a capped 24-cell request is ~300 KB of JSON.stringify
  // on the event loop, uncompressed — no @fastify/compress is registered here). Same shape of cost
  // as its bot-behaviour neighbour, so the same 60/min bucket.
  it('puts the peer-benchmark projection on the expensive bucket despite touching no database', () => {
    expect(tiers('GET', '/api/pro/bot-benchmark')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/pro/bot-benchmark')).not.toContain('ai');
  });

  // GET /api/pro/bot-benchmark/placement — the CUSTOMER side, and a completely different cost
  // argument from its parent's: the parent's cost is the response body, this one's is a DATABASE
  // FOLD (up to 12 repositories × ≤150 pull requests, every thread/comment/review hanging off them,
  // then thirteen metrics per repository × reviewer). Same shape of cost as the bot-behaviour and
  // synthesis-GET neighbours — this process's event loop and this database — so the same 60/min
  // bucket, and emphatically NOT the /api/pro/ catch-all's 600/min GET→read branch that it would
  // otherwise inherit. The parent route's own comment declared this re-decision mandatory the day
  // a placement leg landed; this is that decision.
  it('puts the customer PLACEMENT fold on the expensive bucket, decided not inherited', () => {
    expect(tiers('GET', '/api/pro/bot-benchmark/placement')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/pro/bot-benchmark/placement')).not.toContain('ai');
  });

  // ⚠ THE NEAR-MISS GUARD. Both entries are EXACT `===`, and the routes differ from the fourth
  // character of a segment. A `startsWith('/api/pro/bot-b')` would pass the assertions above and
  // silently re-tier their siblings; asserting they resolve INDEPENDENTLY is what catches that.
  it('does not let the benchmark entries swallow their siblings', () => {
    expect(tiers('GET', '/api/pro/bot-behaviour')).toEqual(['search', 'read']);
    // A path that merely starts with a benchmark route's spelling is NOT that route, so it falls
    // through to the /api/pro/ catch-all's GET→read branch.
    expect(tiers('GET', '/api/pro/bot-benchmark/cells')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/bot-benchmark/placements')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/bot-benchmark/placement/extra')).toEqual(['read']);
  });

  // /api/pro/synthesis (P2.1) — one endpoint, two verbs, two DECIDED tiers. The POST is a real
  // model spend (Haiku behind a payload-hash $0 cache) → the `ai` pair, same as every generator.
  // The free GET recomputes the payload hash via getSynthesisInput, i.e. it re-runs the
  // drill-down's own population fold (the flagging label scan / the volume merged-PR walk) — the
  // bot-behaviour shape of cost — so it must sit on `search`, not inherit the /api/pro/
  // catch-all's 600/min GET→read branch.
  it('tiers the synthesis endpoint per verb: POST on the AI pair, GET on the expensive read bucket', () => {
    expect(tiers('POST', '/api/pro/synthesis')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/pro/synthesis')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/pro/synthesis')).not.toContain('ai');
  });

  // /api/pro/flow-pointers — Chronology's pointers, tiered by copying synthesis: the POST is a
  // model spend, the free GET re-runs the Chronology fold for its `stale` probe.
  it('tiers the Chronology pointers per verb: POST on the AI pair, GET on the expensive read bucket', () => {
    expect(tiers('POST', '/api/pro/flow-pointers')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/pro/flow-pointers')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/pro/flow-pointers')).not.toContain('ai');
  });

  // Reports → Stories: the core list is DB-only (`read` fall-through).
  it('tiers Reports → Stories: the list on read', () => {
    expect(tiers('GET', '/api/stories')).toEqual(['read']);
  });

  // The story label run: the run's status is a memory read; only the label run's POST bills.
  it('tiers the story label run: the POST on ai, everything else on read', () => {
    expect(tiers('POST', '/api/story-health/label')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/story-health/label')).toEqual(['read']);
    expect(tiers('POST', '/api/story-health/label/cancel')).toEqual(['read']);
  });

  // This sprint: the refresh kicks a tracker read, Ask bills one Haiku completion per turn; everything
  // else is a DB read. Only a reader's pick writes to a tracker. "Check against code" is gone.
  it('tiers This sprint per route', () => {
    expect(tiers('GET', '/api/sprint-graph')).toEqual(['read']);
    // The change token the SPA polls: DB only.
    expect(tiers('GET', '/api/sprint-graph/token')).toEqual(['read']);
    expect(tiers('POST', '/api/sprint-graph/ask')).toEqual(['ai', 'ai_hourly']);
    // Reports → Download report: the figures are a heavy DB read; each slide's commentary bills one completion.
    expect(tiers('GET', '/api/reports/ai-adoption')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/reports/ai-adoption/commentary')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/reports/ai-adoption-x')).not.toContain('search');
    expect(tiers('POST', '/api/reports/ai-adoption/commentary-x')).not.toContain('ai');
    expect(tiers('PUT', '/api/sprint-stories/statuses')).toEqual(['read']);
    // The story view (the ticket tab): DB-only, decided.
    expect(tiers('GET', '/api/ticket-prs')).toEqual(['read']);
    expect(tiers('GET', '/api/releases')).toEqual(['read']);
    // Releases: one stored release is DB only; the dialog's preview may spend model dollars; Confirm
    // re-reads the tickets (tracker quota) and writes tags, pre-releases and comments (GitHub writes).
    expect(tiers('GET', '/api/releases/12')).toEqual(['read']);
    expect(tiers('POST', '/api/releases/preview')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('POST', '/api/releases/refresh')).toEqual(['search']);
    // "Show 50 more" starts the scan (history pages + ticket reads): the `sync` bucket.
    expect(tiers('POST', '/api/releases/older-tags')).toEqual(['sync']);
    expect(tiers('POST', '/api/releases')).toEqual(['search', 'github_write']);
    // The releasable ticks: DB only (the tag sync's catch-up reads GitHub
    // later, in the settle sweep).
    expect(tiers('PUT', '/api/workspaces/3/release-repos')).toEqual(['read']);
    expect(tiers('GET', '/api/ticket-story')).toEqual(['read']);
    // The story view's status picker — a tracker write: Jira quota on both.
    expect(tiers('GET', '/api/ticket-status/transitions')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/ticket-status')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/ticket-status/transitions')).not.toEqual(['search', 'read']);
    expect(tiers('PUT', '/api/ticket-status')).not.toEqual(['search', 'read']);
    expect(tiers('POST', '/api/ticket-update')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/ticket-update')).not.toEqual(['search', 'read']);
    expect(tiers('GET', '/api/ticket-update/current')).toEqual(['read']);
    // The assignee picker: the list spends tracker quota; the pick is a tracker (or GitHub) write.
    expect(tiers('GET', '/api/ticket-assignees')).toEqual(['search', 'read']);
    expect(tiers('POST', '/api/ticket-assignee')).toEqual(['search', 'github_write']);
    expect(tiers('POST', '/api/ticket-assignees')).not.toEqual(['search', 'read']);
    expect(tiers('PUT', '/api/ticket-assignee')).not.toEqual(['search', 'github_write']);
    // With AI on (local) a refresh may start up to three ticket checks — agent runs.
    expect(tiers('POST', '/api/sprint-stories/refresh')).toEqual(
      config.aiEnabled ? ['search', 'ai', 'ai_hourly'] : ['search', 'read'],
    );
  });

  // /api/pro/bot-themes — the revived Bots "What they're flagging" panel. Both tiers land via
  // the /api/pro/ catch-all and are pinned here so the family's placement is explicit: the POST
  // /refresh is a real model spend (Haiku behind a payload-hash $0 cache) → the `ai` pair; the
  // GET is a PURE cache read of one indexed row, DELIBERATELY without a stale probe (a probe
  // would re-run the whole getBotReviewComments corpus fold per Bots-tab open — the exact cost
  // that puts its synthesis sibling's GET on `search`), so unlike that sibling it stays on the
  // plain read bucket.
  it('tiers the bot-themes pair per verb: refresh POST on the AI pair, the cached GET on read', () => {
    expect(tiers('POST', '/api/pro/bot-themes/refresh')).toEqual(['ai', 'ai_hourly']);
    expect(tiers('GET', '/api/pro/bot-themes')).toEqual(['read']);
    expect(tiers('GET', '/api/pro/bot-themes')).not.toContain('search');
  });

  // /api/ml-status is POLLED every few seconds while a sync round is open (it is what lets the
  // progress UI represent the model pass rather than stopping at the GitHub walk). Its backlog
  // half is the rollup's unlabelled-count joins repeated PER WORKSPACE, so the 600/min blanket
  // `read` bucket would be the wrong answer for a route a client hits on a timer.
  it('puts the polled enrichment-status route on the expensive bucket, not the blanket read one', () => {
    expect(tiers('GET', '/api/ml-status')).toEqual(['search', 'read']);
  });

  // GET /api/daily-brief (P3.1/P3.3) — free counts, but ONE call folds the consolidated feed +
  // the insights cards + the resolve backlog, and `?rollup=1` multiplies by workspace count (the
  // compare-route cost shape). A DELIBERATE `search` entry — the TTL cache bounds work per
  // request, the tier bounds request count; neither substitutes for the other.
  it('puts the daily-brief fold on the expensive bucket, not the blanket read one', () => {
    expect(tiers('GET', '/api/daily-brief')).toEqual(['search', 'read']);
  });

  // GET /api/attention — the Pending board. It used to be a plain card read on the blanket
  // bucket; it now ALSO runs `scoreCards` (approvals fold + untouched-thread group-by + a PR
  // select) on top of a `getWorkspaceInsights` whose maintained-repo resolution the merge-card
  // emitter makes effectively unconditional. The negative assertion is the point: the failure
  // this file guards against is a tier left on the default after the cost moved.
  it('puts the attention board on the expensive bucket after it absorbed the ranked head', () => {
    expect(tiers('GET', '/api/attention')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/attention')).not.toEqual(['read']);
  });

  // POST /api/attention/liveness — the board's batched GitHub sweep. Two `nodes(ids:)` GraphQL
  // requests per call, so it belongs with the other client-driven GitHub-hydrating reads and NOT
  // on the blanket bucket its sibling GET's URL family might suggest. The negative assertions are
  // the point: `read` is the tier it would inherit by falling through, and `github_write` is the
  // one a "it's a POST that touches GitHub" reading would reach for — it writes nothing upstream.
  it('puts the pending-board liveness sweep on the pr_detail bucket, not read or github_write', () => {
    expect(tiers('POST', '/api/attention/liveness')).toEqual(['pr_detail', 'read']);
    expect(tiers('POST', '/api/attention/liveness')).not.toEqual(['read']);
    expect(tiers('POST', '/api/attention/liveness')).not.toEqual(['github_write']);
  });

  // POST /api/attention/ai-reviews/seen — one UPDATE of one column, no GitHub, no model: `read`,
  // DECIDED (an exact match), and never the GitHub-write bucket a "mutating POST" reading would pick.
  it('puts the AI reviews seen stamp on the read bucket', () => {
    expect(tiers('POST', '/api/attention/ai-reviews/seen')).toEqual(['read']);
    expect(tiers('POST', '/api/attention/ai-reviews/seen')).not.toEqual(['github_write']);
    // The AI Review tab's per-run seen stamp: one UPDATE, exact path — never the AI bucket.
    expect(tiers('POST', '/api/prs/12/claude-review/seen')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/12/claude-review/seen/x')).not.toEqual(['read']);
  });

  // GET /api/flow-findings — the Chronology tab. PAID (`periodReports`) but deterministic, with no
  // model and no GitHub, which is exactly the profile that would otherwise be waved onto the
  // 600/min blanket bucket: one call
  // runs the lane resolver, the shared first-human-review fold, a thread-path scan, an in-window
  // review scan, a merged-PR walk with its approving reviews, an open-PR snapshot with the
  // approvals fold and the round-trip comment join. The negative assertion is the point.
  it('puts the bottlenecks fold on the expensive bucket, not the blanket read one', () => {
    expect(tiers('GET', '/api/flow-findings')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/flow-findings')).not.toEqual(['read']);
    // Chronology over time (26 weeks of the same walk) rides the same bucket.
    expect(tiers('GET', '/api/flow-trend')).toEqual(['search', 'read']);
    // Deterministic — no model behind it, so it must never be swept onto the BILLED `ai` bucket
    // either. Paid ≠ AI: the `ai` tier meters token spend, and this route spends none.
    expect(tiers('GET', '/api/flow-findings')).not.toContain('ai');
    // Storing the view is a one-row DB write: the workspace-CRUD read tier.
    expect(tiers('PUT', '/api/workspaces/3/flow-view')).toEqual(['read']);
  });

  // The flagging drill-down re-runs the strip's whole 50k-row label scan (or the whole windowed
  // thread scan + clustering) on EVERY page, because the population is a JS fold over a JSON
  // column and the offset is a slice over it — and an IntersectionObserver fires it repeatedly
  // while the user scrolls. Nothing above it in `tierFor` matches an `/api/bot-analytics/*` path,
  // so without an explicit predicate it would fall through to the 600/min blanket bucket: this
  // file's documented failure mode, now three times over.
  it('puts the flagging drill-down on the expensive bucket, not the blanket read one', () => {
    expect(tiers('GET', '/api/bot-analytics/flagging')).toEqual(['search', 'read']);
    // ...and it must not sweep in the always-loaded panel it drills into.
    expect(tiers('GET', '/api/bot-analytics')).toEqual(['read']);
  });

  // The volume family walks every merged PR in the window (up to 5000) plus three grouped comment
  // counts over that population on EVERY request. Both paths are spelled into one
  // both-ends-anchored regex; without it they would land on the 600/min blanket bucket with no error anywhere, this file's
  // documented failure mode.
  it('puts the bot-comment-volume family on the expensive bucket', () => {
    expect(tiers('GET', '/api/bot-analytics/volume')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/bot-analytics/volume/scatter')).toEqual(['search', 'read']);
    // ...and the anchoring must not sweep in a neighbour or a path that merely starts the same.
    expect(tiers('GET', '/api/bot-analytics')).toEqual(['read']);
    expect(tiers('GET', '/api/bot-analytics/volumes')).toEqual(['read']);
    expect(tiers('GET', '/api/bot-analytics/volume/scatter/extra')).toEqual(['read']);
    // The removed `/prs` drill-down (2026-11-20) no longer matches the family.
    expect(tiers('GET', '/api/bot-analytics/volume/prs')).toEqual(['read']);
  });

  it('throttles sync triggers and repo-add (each starts a backfill)', () => {
    expect(tiers('POST', '/api/repos/5/sync')).toEqual(['sync']);
    expect(tiers('POST', '/api/repos')).toEqual(['sync']);
  });

  // GET /api/prs/:id hydrates bodies from GitHub on every call under lean storage (the default
  // in BOTH modes), so it converts HTTP requests 1:1 into GraphQL requests.
  it('gives PR/thread detail its own tighter bucket', () => {
    expect(tiers('GET', '/api/prs/42')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/threads/9')).toEqual(['pr_detail', 'read']);
    // Sub-routes that only read already-synced rows are DB-only — not the hydration path.
    expect(tiers('GET', '/api/prs/42/bot-behaviour')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/bot-dedup')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/mention-candidates')).toEqual(['read']);
  });

  // merge-options fires up to five live GitHub calls (merge config, mergeability, the
  // merge-queue GraphQL probe) and /files pulls every patch — both spend MORE upstream quota
  // per request than GET /api/prs/:id itself, so they must share its bucket rather than sit on
  // the 600/min blanket backstop just because they happen to have a path segment after the id.
  //
  // `checks/<jobId>/logs` and `suggested-reviewers` joined them later: the first 302s to a signed
  // blob it then range-fetches, the second reads CODEOWNERS over REST plus a team-history GraphQL
  // probe. `suggested-reviewers` was previously asserted HERE as a DB-only `read` route — the
  // assertion pinned a mistake, because github/reviewer-suggest.ts:35 takes an access token. A test
  // that encodes the current behaviour is only evidence of intent when the behaviour is right.
  it('puts the hydrating PR sub-routes on the detail bucket too', () => {
    expect(tiers('GET', '/api/prs/42/merge-options')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/files')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/suggested-reviewers')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/checks/9876543/logs')).toEqual(['pr_detail', 'read']);
  });

  // "Ask someone else" (Pending's waiting row, the PR pane's reviewers area) runs the SAME
  // suggestion pipeline as `suggested-reviewers` — CODEOWNERS over REST — so the same bucket. The
  // review waits beside it are two DB selects: `read`, decided, and the confirm click rides the
  // existing `request-reviewers` write (github_write, asserted below).
  it('puts "Ask someone else" on the detail bucket and the review waits on read', () => {
    expect(tiers('GET', '/api/prs/42/reviewer-candidate')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/reviewer-candidates')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/review-waits')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/42/request-reviewers')).toEqual(['github_write']);
  });

  // "Someone else" (the PR pane's picker) is DB only: who authored or merged a PR in the workspace.
  // `read`, decided; the press rides `request-reviewers` (github_write).
  it('puts the "Someone else" people list on read', () => {
    expect(tiers('GET', '/api/prs/42/askable-people')).toEqual(['read']);
  });

  // The Changes tab's two click-gated file reads: a gap marker's "Show N hidden lines" (one file's
  // raw text) and "Load full diff" (both sides + the merge base). Spelled with their exact segments
  // — `files/contents` (GitHub's own plural) or `file/content` must NOT ride the detail bucket.
  it('puts the Changes tab file-content reads on the detail bucket', () => {
    expect(tiers('GET', '/api/prs/42/files/content')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/files/diff')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/files/contents')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/file/content')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/files/content/x')).toEqual(['read']);
  });

  // A repo's Code tab: the listing can clone, a file read can download one body. Both on the
  // detail bucket; neighbours spelled differently stay on read.
  it('puts the repo Code tab reads on the detail bucket', () => {
    expect(tiers('GET', '/api/repos/7/code/tree')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/repos/7/code/file')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/repos/7/code/files')).toEqual(['read']);
    expect(tiers('GET', '/api/repos/7/code/tree/x')).toEqual(['read']);
  });

  // The bare id must keep matching, and a sibling that is NOT in the alternation must not be
  // swept in by the optional group — the regex has to stay anchored at both ends.
  it('does not widen the detail bucket beyond the listed sub-routes', () => {
    expect(tiers('GET', '/api/prs/42')).toEqual(['pr_detail', 'read']);
    expect(tiers('GET', '/api/prs/42/claude-review')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/42/files/extra')).toEqual(['read']);
  });

  // POST /api/prs/:id/refresh — the PrDetail live poll + its manual Refresh button. A
  // mutating verb with GET-shaped cost (probe-gated; a changed tick spends a syncOnePr
  // walk), so it must share the prDetail bucket: github_write would let the poll starve
  // real writes, and the 600/min blanket read bucket is the file's documented silent
  // failure mode for a route that can spend GitHub quota.
  it('puts the PR refresh poll on the detail bucket, not github_write or the blanket read', () => {
    expect(tiers('POST', '/api/prs/42/refresh')).toEqual(['pr_detail', 'read']);
    // ...and the GET spelling must not exist as a cheap alias.
    expect(tiers('GET', '/api/prs/42/refresh')).toEqual(['read']);
  });

  // The guard on the fix above: `merge` prefix-matches `merge-options`, so a careless widening
  // could steal the merge WRITE verbs out of github_write and hand them a 600/min ceiling.
  it('does not pull any merge WRITE route off github_write', () => {
    expect(tiers('PUT', '/api/prs/42/merge')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/merge')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/merge-queue')).toEqual(['github_write']);
    expect(tiers('DELETE', '/api/prs/42/auto-merge')).toEqual(['github_write']);
  });

  it('throttles writes that reach the GitHub API', () => {
    expect(tiers('POST', '/api/threads/9/reply')).toEqual(['github_write']);
    expect(tiers('POST', '/api/bot-threads/resolve')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/approve')).toEqual(['github_write']);
    // Spelled out in hitsGithub: `approve` is anchored after the id and does NOT prefix-match it.
    expect(tiers('POST', '/api/prs/42/withdraw-approval')).toEqual(['github_write']);
    // Spelled out in hitsGithub: `request-reviewers` does NOT prefix-match it.
    expect(tiers('POST', '/api/prs/42/request-changes')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/merge')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/resolve-bot-threads')).toEqual(['github_write']);
    // Merge queue + Pierre-side auto-merge. Both verbs of each, because a DELETE that fell
    // through to `read` would let a client hammer GitHub's dequeue at 600/min.
    expect(tiers('POST', '/api/prs/42/merge-queue')).toEqual(['github_write']);
    expect(tiers('DELETE', '/api/prs/42/merge-queue')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/auto-merge')).toEqual(['github_write']);
    // Pending → Dependencies' bulk "Merge or arm all" — one merge or probe+arm per listed PR.
    expect(tiers('POST', '/api/dependencies/merge-all')).toEqual(['github_write']);
    // Its setting is a DB write on the workspace (the sweeper is server-paced).
    expect(tiers('PUT', '/api/workspaces/3/dependency-auto-merge')).toEqual(['read']);
    // Settings → Dependencies and its log: DB only (the automation itself is server-paced).
    expect(tiers('PUT', '/api/workspaces/3/dependency-automation')).toEqual(['read']);
    expect(tiers('GET', '/api/workspaces/3/dependency-automation')).toEqual(['read']);
    expect(tiers('GET', '/api/dependencies/automation-log')).toEqual(['read']);
    expect(tiers('DELETE', '/api/prs/42/auto-merge')).toEqual(['github_write']);
  });

  // Every one of these five was falling through to the 600/min blanket `read` bucket: the
  // alternation spelled `comments`/`reviews` in the plural while the routes are singular, and
  // `close` / `ci/rerun` / `request-reviewers` were simply missing. Asserted by their EXACT
  // path so a spelling drift fails here rather than silently un-throttling a GitHub write.
  it('throttles the PR write routes whose exact segment the classifier used to miss', () => {
    // The most upstream-expensive write in the family: head sha + file patches to anchor the
    // line, the post itself, then a resync and a forced fresh PR_DETAIL_QUERY.
    expect(tiers('POST', '/api/prs/42/review-comment')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/comment')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/close')).toEqual(['github_write']);
    // ⚠ `close` does NOT prefix-match `reopen`, so unlike `comment`/`comments` there is no
    // coincidence to fall back on: omit the segment and the reopen route silently takes the
    // 600/min blanket `read` bucket while spending a GitHub REST write per call.
    expect(tiers('POST', '/api/prs/42/reopen')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/ci/rerun')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/42/request-reviewers')).toEqual(['github_write']);
  });

  // The widening above must not swallow the two purely-local PR bookkeeping writes, which
  // never touch GitHub and are called on every PR the user so much as looks at.
  it('leaves the local-only view bookkeeping writes on the read tier', () => {
    expect(tiers('POST', '/api/prs/42/mark-viewed')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/42/dismiss')).toEqual(['read']);
    expect(tiers('POST', '/api/prs/mark-all-viewed')).toEqual(['read']);
  });

  // The two new cross-account GETs are pure DB reads off already-synced rows — no GitHub
  // call, no LLM — so the generous backstop is correct. Pinned so that a later change which
  // gives either a live GitHub fetch has to come back here and move it deliberately.
  it('leaves the DB-only armed-merge and branch-status reads on the read tier', () => {
    expect(tiers('GET', '/api/auto-merge')).toEqual(['read']);
    expect(tiers('GET', '/api/branch-status')).toEqual(['read']);
  });

  // Emoji reactions. NEITHER route lives under /api/prs/<id>/, so neither is reachable from the
  // `hitsGithub` alternation — they are matched by exact string ABOVE the mutating block, and
  // these assertions are what stops that from rotting. Both spend GitHub GraphQL quota: the
  // lookup converts 1:1 into a `nodes(ids:)` call, the toggle is an ordinary mutation.
  it('puts the batched reaction lookup on the detail bucket, not the blanket read', () => {
    expect(tiers('POST', '/api/reactions/lookup')).toEqual(['pr_detail', 'read']);
    // The whole point of the explicit line: it must not be the bare fall-through.
    expect(tiers('POST', '/api/reactions/lookup')).not.toEqual(['read']);
  });

  it('throttles the reaction toggle as the GitHub write it is', () => {
    expect(tiers('POST', '/api/reactions')).toEqual(['github_write']);
    // ...and the two must not collapse into one bucket: a read-shaped 60/min ceiling on the
    // write, or a write ceiling on the poll-shaped read, would each be wrong in its own way.
    expect(tiers('POST', '/api/reactions')).not.toEqual(tiers('POST', '/api/reactions/lookup'));
  });
});

// SEVEN paths under one prefix with FOUR different costs — the exact shape this file gets wrong
// when it guesses, and the reason every line is anchored at BOTH ends. `/conflicts` is a PREFIX
// of both `/conflicts/commit` and `/conflicts/edit`, so an unanchored match would hand the open,
// the commit, the edit, the file read and the stream one bucket, which is right for exactly one
// of them — and the one it would be wrong about most expensively runs `git push`.
describe('tierFor — merge-conflict resolver', () => {
  it('puts the open on the sync bucket — it starts a clone, it writes nothing upstream', () => {
    expect(tiers('POST', '/api/prs/12/conflicts')).toEqual(['sync']);
    expect(tiers('POST', '/api/prs/12/conflicts')).not.toEqual(['read']);
    expect(tiers('POST', '/api/prs/12/conflicts')).not.toContain('github_write');
  });

  it('puts the commit on github_write — it is a real push', () => {
    expect(tiers('POST', '/api/prs/12/conflicts/commit')).toEqual(['github_write']);
    // ⚠ THE NEAR MISS THIS BLOCK EXISTS FOR. The open's line is anchored, so the commit cannot
    // fall into the 20/min sync bucket — and, far worse, an unanchored open line would have put
    // the push there instead of on the write bucket.
    expect(tiers('POST', '/api/prs/12/conflicts/commit')).not.toEqual(
      tiers('POST', '/api/prs/12/conflicts'),
    );
  });

  it('gives the manual edit its own line, tighter than the blanket read', () => {
    // The one route in the app that accepts typed file content. It spends no git and no GitHub
    // quota — it spends RETAINED MEMORY in a shared process — so the 600/min blanket is the
    // wrong ceiling even though it looks like a cheap write.
    expect(tiers('POST', '/api/prs/12/conflicts/edit')).toEqual(['search', 'read']);
    // ⚠ THE NEAR MISS. Without its own anchored line it would fall through to the catch-all
    // `mutating` branch — which is the 600/min read bucket, since `conflicts` is deliberately
    // NOT in the `hitsGithub` alternation.
    expect(tiers('POST', '/api/prs/12/conflicts/edit')).not.toEqual(['read']);
    // ...and it must not be caught by the open's line either, which would bill a keystroke-paced
    // save against the 20/min clone bucket.
    expect(tiers('POST', '/api/prs/12/conflicts/edit')).not.toEqual(
      tiers('POST', '/api/prs/12/conflicts'),
    );
  });

  it('puts one file’s regions on search — the response body IS the work', () => {
    expect(tiers('GET', '/api/prs/12/conflicts/files/0')).toEqual(['search', 'read']);
    expect(tiers('GET', '/api/prs/12/conflicts/files/37')).toEqual(['search', 'read']);
  });

  it('leaves the manifest, the stream and the close on read — DECIDED, not inherited', () => {
    // ⚠ THE MANIFEST IS THE RECOVERY CHANNEL. A proxy cuts the SSE stream at its request cap and
    // the SPA polls this instead, every 2s while a commit runs. On the 600/min `read` bucket that
    // is 30 of 600 for one open overlay; on anything tighter a reader's push outcome becomes
    // unknowable, which is the failure this whole bucket assignment exists to avoid.
    expect(tiers('GET', '/api/prs/12/conflicts')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/12/conflicts/stream')).toEqual(['read']);
    // The DELETE would otherwise match the POST line's path and take the 20/min sync bucket for
    // a `Map.delete`.
    expect(tiers('DELETE', '/api/prs/12/conflicts')).toEqual(['read']);
  });

  it('does not match the SINGULAR spelling (the `comments`/`/comment` trap, one family over)', () => {
    expect(tiers('POST', '/api/prs/12/conflict')).toEqual(['read']);
    expect(tiers('GET', '/api/prs/12/conflict')).toEqual(['read']);
  });

  it('leaves the neighbouring PR writes where they were', () => {
    expect(tiers('POST', '/api/prs/12/merge')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/12/update-branch')).toEqual(['github_write']);
    expect(tiers('POST', '/api/prs/12/refresh')).toEqual(['pr_detail', 'read']);
  });
});

describe('the AI runtime download', () => {
  // "Set up AI" spends bandwidth and a child process, not model dollars or GitHub quota, and is
  // single-flight inside ai/runtime.ts — so it takes the `sync` bucket, spelled exactly.
  it('keeps the Claude spend budget routes on read (no model, no GitHub)', () => {
    expect(tiers('GET', '/api/ai/budget')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/budget')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/budget')).not.toContain('ai');
    // The header's usage item reads the same route: no second usage route, no `ai` bucket on a poll.
    expect(tiers('GET', '/api/ai/budget')).not.toContain('ai');
  });

  it('keeps the AI usage report on read (the ledger read back, no model, no GitHub)', () => {
    expect(tiers('GET', '/api/ai/usage-report')).toEqual(['read']);
  });

  it('keeps the AI provider choice, effort and API-key box on read (one UPDATE, no model, no GitHub)', () => {
    expect(tiers('PUT', '/api/ai/provider')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/provider')).not.toContain('ai');
    expect(tiers('PUT', '/api/ai/effort')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/effort')).not.toContain('ai');
    expect(tiers('PUT', '/api/ai/run-profiles')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/run-profiles')).not.toContain('ai');
    expect(tiers('PUT', '/api/ai/api-key')).toEqual(['read']);
    expect(tiers('PUT', '/api/ai/api-key')).not.toContain('ai');
  });

  it('keeps the disk-space read on read (a local walk, no model, no GitHub)', () => {
    expect(tiers('GET', '/api/storage/clones')).toEqual(['read']);
  });

  it('puts POST /api/ai/runtime/install on the sync tier', () => {
    expect(tiers('POST', '/api/ai/runtime/install')).toEqual(['sync']);
  });

  it('does not sweep a sibling path into it', () => {
    expect(tiers('POST', '/api/ai/runtime/install-now')).not.toEqual(['sync']);
    expect(tiers('GET', '/api/ai/runtime')).toEqual(['read']);
  });

  it('puts the Codex sign-in POSTs on the sync tier and leaves its poll on read', () => {
    expect(tiers('POST', '/api/ai/codex/login')).toEqual(['sync']);
    expect(tiers('POST', '/api/ai/codex/login/cancel')).toEqual(['sync']);
    expect(tiers('POST', '/api/ai/codex/logout')).toEqual(['sync']);
    expect(tiers('GET', '/api/ai/codex/login')).toEqual(['read']);
    expect(tiers('POST', '/api/ai/codex/login-now')).not.toEqual(['sync']);
  });

  it('puts the local scoring download, POST /api/ml/install, on the sync tier too', () => {
    expect(tiers('POST', '/api/ml/install')).toEqual(['sync']);
    expect(tiers('POST', '/api/ml/install-now')).not.toEqual(['sync']);
  });
});

describe('tier limits are ordered sensibly', () => {
  it('AI is the tightest and read the most generous', () => {
    expect(TIERS.ai.limit).toBeLessThan(TIERS.search.limit);
    expect(TIERS.ai.limit).toBeLessThan(TIERS.githubWrite.limit);
    expect(TIERS.prDetail.limit).toBeLessThan(TIERS.read.limit);
    expect(TIERS.read.limit).toBeGreaterThan(TIERS.githubWrite.limit);
  });

  it('the hourly AI window is stricter than 60× the per-minute one', () => {
    // Otherwise the hour bucket would never bind and the second window would be decoration.
    expect(TIERS.aiHourly.limit).toBeLessThan(TIERS.ai.limit * 60);
  });
});

describe('consume — fixed window', () => {
  beforeEach(() => buckets.clear());

  const tier = { name: 'test', limit: 3, windowMs: 1000 };

  it('allows up to the limit, then reports the wait', () => {
    const now = 1_000_000;
    expect(consume('k', tier, now)).toBeNull();
    expect(consume('k', tier, now)).toBeNull();
    expect(consume('k', tier, now)).toBeNull();
    // Fourth in the same window is refused, with a positive Retry-After.
    const wait = consume('k', tier, now);
    expect(wait).not.toBeNull();
    expect(wait!).toBeGreaterThan(0);
  });

  it('keys are independent (one account cannot exhaust another)', () => {
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) consume('a1', tier, now);
    expect(consume('a1', tier, now)).not.toBeNull();
    // A different account still has its full allowance.
    expect(consume('a2', tier, now)).toBeNull();
  });

  it('resets once the window has elapsed', () => {
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) consume('k', tier, now);
    expect(consume('k', tier, now)).not.toBeNull();
    expect(consume('k', tier, now + 1001)).toBeNull();
  });
});
