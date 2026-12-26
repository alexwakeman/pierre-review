// THE ONE RESOLVER for "what effort does this run send?" (packages/shared `ai-effort.ts` holds the
// levels, the words and the provider map — the identity, see its header).
//
// THE CHOICE, PER SURFACE AND VENDOR (2026-11-18, the run profiles — ai/run-profile.ts): an explicitly
// set REVIEW_EFFORT (one of the five levels) WINS everywhere and locks every effort control; otherwise
// the surface's profile (Settings → AI: the review per vendor, AI Fix and Implement story each for their
// own vendor); a profile that says nothing ⇒ the OLD SINGLE LEVEL (`accounts.ai_effort`, PUT
// /api/ai/effort — now the compat path that resets every surface to it), held HERE in memory so a
// change reaches the next run with no restart. Nothing ⇒ DEFAULT (null). No DB import here, for the
// same reason as ai/provider-setting.ts.
//
// WHO IT REACHES (`agenticRunEffort`): EVERY REVIEW — the PR review (lead, specialists, follow-up
// re-reviews), the CI review, the story check (`ticket_review`) and Check threads (2026-11-01) — plus
// AI Fix and Plan first, and "Implement story"'s plan and build passes (`story_plan`, `story_build`;
// owner decision 7, docs/STORY-BUILD.md), on BOTH providers — and NOTHING ELSE. REVIEW_EFFORT and
// REVIEW_DIFF_ONLY_EFFORT reach exactly the same runs as the Settings control (REVIEW_EFFORT IS the
// control, locked), so "Set by REVIEW_EFFORT" under it is the whole story. Every other agent kind
// (diagrams, chats) runs at its provider's own fixed depth
// (`defaultRunEffort`), which reads no environment — except Check against docs, whose read is pinned to
// 'low' on both providers (review/story-docs/prompts.ts STORY_DOCS_EFFORT: the sections' text is in the
// prompt, so it is reading, not search). Still a fixed depth; this setting does not reach it.
//
// A worktree run sends the level. A diff-only review runs ONE STEP LOWER, but never below what Default
// runs it at — unless the chosen level is itself below that, when it runs at the chosen level
// (`diffOnlyEffortAt`). So picking Medium, which is what Default runs Opus 5.6 at, never drops its quick
// reviews to low. REVIEW_DIFF_ONLY_EFFORT, when set, decides every diff-only review on both providers,
// at Default too.
//
// DEFAULT = today's behaviour, exactly:
//   • Claude: worktree medium; diff-only medium on Opus 5.6 (the old pin), low on Sonnet 5.6.
//   • Codex: by depth (deep = high, standard = medium, fast = low), one step lower diff-only.
// ⚠ Opus 5.6 is no longer PINNED on the review and AI Fix: a chosen level or REVIEW_EFFORT moves it like
// any model. Every other kind still runs it at medium. What stays fixed everywhere is adaptive thinking
// (review/model-options.ts).
import { AI_EFFORTS, isAiEffort, stepDownEffort, type AiEffort, type AiEffortSettingStatus, type AiRunSurface } from '@pierre-review/shared';
import type { AgentProviderId, ModelChoice, ModelRole } from './provider.js';
import { profileEffortLevel } from './run-profile.js';

export const REVIEW_EFFORT_ENV = 'REVIEW_EFFORT';
export const REVIEW_DIFF_ONLY_EFFORT_ENV = 'REVIEW_DIFF_ONLY_EFFORT';

let storedEffort: AiEffort | null = null;

/** The stored level (Settings → AI), or null when none is stored. Memory only. */
export function storedAiEffort(): AiEffort | null {
  return storedEffort;
}

/** Hold the stored level in memory (the boot's load, the route's write, tests). null ⇒ Default. */
export function setStoredAiEffort(value: AiEffort | null): void {
  storedEffort = value;
}

function envEffort(env: NodeJS.ProcessEnv, key: string): AiEffort | null {
  const raw = env[key]?.trim().toLowerCase();
  return isAiEffort(raw) ? raw : null;
}

/** REVIEW_EFFORT when set to a known level; null when unset, empty or unknown. */
export function aiEffortEnvSetting(env: NodeJS.ProcessEnv = process.env): AiEffort | null {
  return envEffort(env, REVIEW_EFFORT_ENV);
}

/** THE OLD SINGLE LEVEL, read at call time: REVIEW_EFFORT, else the stored one, else null (Default).
 *  A run reads `surfaceEffortLevel` instead (the profiles fall back to this). */
export function chosenAiEffort(env: NodeJS.ProcessEnv = process.env): AiEffort | null {
  return aiEffortEnvSetting(env) ?? storedEffort;
}

/** The level and who chose it (`MeResponse.ai.effortSetting`). */
export function aiEffortSettingStatus(env: NodeJS.ProcessEnv = process.env): AiEffortSettingStatus {
  const fromEnv = aiEffortEnvSetting(env);
  return fromEnv ? { value: fromEnv, source: 'env' } : { value: storedEffort, source: 'settings' };
}

/** Codex's own depth per role (CODEX-SPIKE.md § 8): what Codex runs at by Default. */
export const CODEX_DEFAULT_EFFORT_FOR_ROLE: Readonly<Record<ModelRole, AiEffort>> = {
  deep: 'high',
  standard: 'medium',
  fast: 'low',
};

/**
 * The effort a run sends when the Settings level does NOT reach it: every kind outside the review and
 * AI Fix, and those too while the level is Default. Claude: medium, and diff-only medium on Opus (deep),
 * low otherwise. Codex: by role, one step lower diff-only. Reads NO environment — REVIEW_EFFORT and
 * REVIEW_DIFF_ONLY_EFFORT reach only `agenticRunEffort`'s runs. Pure.
 */
export function defaultRunEffort(provider: AgentProviderId, role: ModelRole, mode: 'diff_only' | 'worktree'): AiEffort {
  if (provider === 'codex') {
    const base = CODEX_DEFAULT_EFFORT_FOR_ROLE[role];
    return mode === 'worktree' ? base : stepDownEffort(base);
  }
  if (mode === 'worktree') return 'medium';
  return role === 'deep' ? 'medium' : 'low';
}

const rank = (e: AiEffort): number => AI_EFFORTS.indexOf(e);
const lowerOf = (a: AiEffort, b: AiEffort): AiEffort => (rank(a) <= rank(b) ? a : b);
const higherOf = (a: AiEffort, b: AiEffort): AiEffort => (rank(a) >= rank(b) ? a : b);

/**
 * A diff-only review's effort at a chosen `level`, given what Default runs that review at
 * (`atDefault`): one step lower, but never below `atDefault` — nor above `level`, so a level chosen
 * below Default runs at that level. Pure.
 */
export function diffOnlyEffortAt(level: AiEffort, atDefault: AiEffort): AiEffort {
  return higherOf(stepDownEffort(level), lowerOf(level, atDefault));
}

/**
 * THE LEVEL a surface runs `provider` at (null ⇒ Default): REVIEW_EFFORT when set, else the surface's
 * run profile (Settings → AI; ai/run-profile.ts — the review's per vendor, AI Fix's and Implement's for
 * their own vendor, Default for the other), else — no profile says — the old single level.
 */
export function surfaceEffortLevel(surface: AiRunSurface, provider: AgentProviderId, env: NodeJS.ProcessEnv = process.env): AiEffort | null {
  const fromEnv = aiEffortEnvSetting(env);
  if (fromEnv) return fromEnv;
  const fromProfile = profileEffortLevel(surface, provider);
  return fromProfile === undefined ? storedEffort : fromProfile;
}

/**
 * THE EFFORT of a review / AI Fix / Plan first / story plan / story build run on `provider`: the
 * surface's level (`surfaceEffortLevel`; `surface` defaults to the review) on a worktree run;
 * diff-only, REVIEW_DIFF_ONLY_EFFORT when set (at any level, on both providers), else
 * `diffOnlyEffortAt` — per vendor, from that vendor's level; Default ⇒ `defaultRunEffort`. Read once
 * per run, at its start; the run stores what it used.
 */
export function agenticRunEffort(
  provider: AgentProviderId,
  choice: Pick<ModelChoice, 'role'>,
  mode: 'diff_only' | 'worktree',
  env: NodeJS.ProcessEnv = process.env,
  surface: AiRunSurface = 'review',
): AiEffort {
  const level = surfaceEffortLevel(surface, provider, env);
  const atDefault = defaultRunEffort(provider, choice.role, mode);
  if (mode === 'worktree') return level ?? atDefault;
  const fromEnv = envEffort(env, REVIEW_DIFF_ONLY_EFFORT_ENV);
  if (fromEnv) return fromEnv;
  return level == null ? atDefault : diffOnlyEffortAt(level, atDefault);
}


/**
 * `agenticRunEffort` with ONE RUN'S LEVEL named by the reader for that run only (a local branch review's
 * `effort` argument): it stands in for the surface's level — a diff-only run one step lower, as the
 * setting. A set REVIEW_EFFORT still wins and locks it; REVIEW_DIFF_ONLY_EFFORT still decides diff-only.
 * `oneRun` null ⇒ exactly `agenticRunEffort`.
 */
export function runEffortFor(
  provider: AgentProviderId,
  choice: Pick<ModelChoice, 'role'>,
  mode: 'diff_only' | 'worktree',
  oneRun: AiEffort | null,
  env: NodeJS.ProcessEnv = process.env,
): AiEffort {
  if (oneRun == null || aiEffortEnvSetting(env) != null) return agenticRunEffort(provider, choice, mode, env);
  if (mode === 'worktree') return oneRun;
  return envEffort(env, REVIEW_DIFF_ONLY_EFFORT_ENV) ?? diffOnlyEffortAt(oneRun, defaultRunEffort(provider, choice.role, mode));
}
