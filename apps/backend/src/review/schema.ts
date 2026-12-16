import type { z as Zod } from "zod";
import { loadZod } from "../ai/runtime.js";
import { buildDocCitationsField, buildDocReferencesField } from "../reference-docs/review-refs.js";
import { JUDGEMENT_HOW_MAX } from "@pierre-review/shared";
import { THREAD_REASON_CHARS } from "./claude-review/threads.js";

// ⚠ zod is NOT imported here as a value. It comes from the AI runtime (ai/runtime.ts), the SAME
// install the Agent SDK uses — a second zod instance silently breaks the SDK's tool-schema
// conversion, and on an npm install zod exists only once the reader has set AI up. So the shape is
// BUILT from a zod namespace handed in, and `submitReviewShape()` builds it from the runtime's.
type ZodNs = typeof Zod;

// The structured-output contract for the in-process `submit_review` MCP tool.
// Exported as a raw zod shape (what `tool()` wants) plus an assembled object
// schema (for validation in tests / belt-and-suspenders parsing).
//
// ⚠ EVERY FOLLOW-UP / REVIEW-THREAD FIELD IS OPTIONAL, so a run with none of those sections
// submits exactly the old shape and validates exactly as before. The prompt — not this schema —
// requires `followUp` / `threads` when the user message carries those sections, and
// the server reconciles whatever arrives (missing refs become 'not_checked'). 'not_checked' is in
// NO enum here: only the server writes it.
//
// There is NO `tickets` field: user stories left the PR review for the ticket review
// (review/ticket-review/, its own `submit_ticket_review`). A stray `tickets` key is stripped by
// zod's default object parsing, so nothing a model sends here can become a story verdict.
//
// There is NO `ciFailures` field either: failing CI left the PR review for the CI review
// (review/ci-review/, its own `submit_ci_review`). A stray `ciFailures` key is stripped the same way.

// THE REFERENCE LIBRARY (`opts.docs`, docs/REFERENCE-DOCS.md § Use in reviews): only when the
// workspace's library is in use does the shape gain `docReferences` and a finding's `docRefs`. Without
// it the shape is EXACTLY the one below — the tool schema a run without the library sees is unchanged.
//
// THE TICKETS' OPEN POINTS (`opts.openPoints`, docs/CLAUDE-REVIEW.md § Open points): only when the
// user message carries an "Open points on the ticket" section does the shape gain `openPoints`. Without
// it the shape is unchanged, exactly as for the library.
//
// THE PUSH SUMMARY (`opts.pushSummary`, docs/CLAUDE-REVIEW.md § Push summaries): only when the user
// message carries a "Push summary" section does the shape gain `pushSummary`. Without it the shape is
// unchanged, exactly as for the library.
export function buildSubmitReviewShape(
  z: ZodNs,
  opts: { docs?: boolean; openPoints?: boolean; pushSummary?: boolean } = {},
) {
  const base = buildBaseReviewShape(z);
  const withPoints = {
    ...(opts.openPoints ? { openPoints: buildOpenPointsField(z) } : {}),
    ...(opts.pushSummary ? { pushSummary: buildPushSummaryField(z) } : {}),
  };
  if (!opts.docs) return { ...base, ...withPoints };
  return {
    ...base,
    findings: z.array(base.findings.element.extend({ docRefs: buildDocCitationsField(z) })),
    docReferences: buildDocReferencesField(z),
    ...withPoints,
  };
}

/** The `pushSummary` field: what the pushes this review covers changed. Never a verdict. */
export function buildPushSummaryField(z: ZodNs) {
  return z
    .string()
    .nullable()
    .optional()
    .describe(
      "Only when the user message has a 'Push summary' section: what those pushes changed and how that bears on the earlier findings and review threads. At most two sentences, or three or four short bullets that start with '- '.",
    );
}

/** The `openPoints` field: the code in the PR that depends on each open point. Never a verdict. */
export function buildOpenPointsField(z: ZodNs) {
  return z
    .array(
      z.object({
        ref: z.string().describe("The open point's ref from the 'Open points on the ticket' section, e.g. 'OP1'."),
        code: z
          .array(
            z.object({
              path: z.string(),
              line: z.number().int().nullable().optional(),
              note: z.string().describe('One sentence: what in this code depends on the open point.'),
            }),
          )
          .describe('Each place in this pull request that depends on the point; an empty list when none does.'),
      }),
    )
    .optional()
    .describe("Only when the user message has an 'Open points on the ticket' section: one entry per point there. They never change the verdict.");
}

function buildBaseReviewShape(z: ZodNs) {
  return {
    summary: z.string(),
    verdict: z.enum(["COMMENT", "REQUEST_CHANGES", "APPROVE"]),
    scopeUsed: z.enum(["diff_only", "worktree"]),
    findings: z.array(
      z.object({
        path: z.string(),
        // null/omitted ⇒ file-level / unanchored finding.
        line: z.number().int().nullable().optional(),
        side: z.enum(["LEFT", "RIGHT"]).optional(),
        // No 'praise': a review posts only what needs the author's attention. What is good goes in
        // ONE "Good:" line of the summary instead. Stored praise rows on older runs stay readable
        // (the shared ClaudeFindingSeverity keeps the member) and are hidden on every read.
        severity: z.enum(["blocker", "warning", "nit", "question"]),
        title: z.string(),
        body: z.string(),
        suggestion: z.string().nullable().optional(),
        priorRef: z
          .string()
          .nullable()
          .optional()
          .describe(
            "Only when this finding raises a finding from the 'Previous review' section again: its ref, e.g. 'P3'. Leave it out otherwise.",
          ),
        lens: z
          .enum(["design", "tests", "impact", "accessibility", "security", "performance"])
          .nullable()
          .optional()
          .describe(
            "Deep reviews only: the specialist angle this finding comes from ('design' for an architecture-level comment). Leave it out for a general finding.",
          ),
        sameAs: buildSameAsField(z).describe(
          "The refs of the review threads (e.g. 'R2') and earlier findings (e.g. 'P1') in this message that describe the same defect as this finding. An empty list when there are none.",
        ),
      }),
    ),
    followUp: z
      .array(
        z.object({
          ref: z.string().describe("The previous finding's ref, e.g. 'P1'."),
          status: z.enum([
            "addressed",
            "partly_addressed",
            "not_addressed",
            "no_longer_applies",
            "reply_accepted",
            "reply_disputed",
          ]),
          explanation: z
            .string()
            .describe(
              "One or two sentences naming what changed, or saying that nothing did.",
            ),
          // ⚠ NOT required and no `.max()`, like a thread's `reason`: a line a few characters over
          // (or missing) must never reject the whole submit call. The server clips it (`oneLineHow`).
          how: z
            .string()
            .nullable()
            .optional()
            .describe(
              `ONE line, at most ${JUDGEMENT_HOW_MAX} characters. addressed or no_longer_applies: how it was dealt with. not_addressed or partly_addressed: the one thing still needed to resolve it. reply_accepted: the reason you accepted.`,
            ),
          acceptKind: z
            .enum(["not_valid", "deferred"])
            .nullable()
            .optional()
            .describe(
              "Only with status 'reply_accepted': 'not_valid' when the reply shows the finding was wrong or does not apply, 'deferred' when it promises a reasonable later fix.",
            ),
          reply: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Only with a reply_ status: the short reply to post on the thread. For reply_accepted one sentence acknowledging it; for reply_disputed a short, polite, specific pushback.",
            ),
          replyRef: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Only with a reply_ status on a finding that lists PR comments (C1, C2, …): the ref of the PR comment that answers this finding.",
            ),
          fixRepo: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Only with a reply_ status: when the change the finding asks for cannot be made in this pull request's repository, the other repository it belongs in, as 'owner/name'. In every other case it is null.",
            ),
          remedy: z
            .string()
            .nullable()
            .optional()
            .describe(
              "Only with a reply_ status: when the reply puts the fix off and you do not accept that, ONE line naming a concrete change this pull request can make to deal with the finding. null when no change in this pull request can deal with it.",
            ),
        }),
      )
      .optional()
      .describe(
        "One entry per finding in the 'Previous review' section, each ref at most once. Leave out a ref whose code you cannot see rather than guess. Leave the whole field out when there is no such section.",
      ),
    threads: z
      .array(buildThreadReportItem(z))
      .optional()
      .describe(
        "Only when the user message has a 'Review threads' section: one entry per thread there, each ref once. Leave out a ref whose code you cannot see rather than guess. Leave the whole field out otherwise.",
      ),
  };
}

/**
 * ONE review-thread report — the PR review's `threads` items AND the Check threads pass's
 * `submit_threads` items (review/claude-review/thread-check.ts), so the two can never drift.
 * `reason` is asked for (≤ THREAD_REASON_CHARS) but never schema-enforced: the server clips it on reconcile.
 */
export function buildThreadReportItem(z: ZodNs) {
  return z.object({
    ref: z.string().describe("The thread's ref from the 'Review threads' section, e.g. 'R2'."),
    validity: z.enum(["valid", "partly_valid", "not_valid", "unclear"]),
    addressed: z.enum(["addressed", "partly_addressed", "not_addressed", "unclear"]),
    explanation: z
      .string()
      .describe("One or two sentences that name the code you checked."),
    // ⚠ NO zod `.max()` and not required: a reason a few characters over (or missing) would reject
    // the WHOLE submit call — findings and story too — when the server's `oneLineReason` clips it
    // anyway. The limit lives in the description and the clip.
    reason: z
      .string()
      .nullable()
      .optional()
      .describe(
        `One line, at most ${THREAD_REASON_CHARS} characters: why. addressed: how it was dealt with. not_addressed or partly_addressed: the one thing still needed to resolve it. Shown under the verdict.`,
      ),
    draftReply: z
      .string()
      .nullable()
      .optional()
      .describe("Optional: a short reply the author could post on the thread."),
    // ⚠ Not required, like `reason`: the server's gate decides whether it stands (threads.ts).
    deferred: z
      .boolean()
      .nullable()
      .optional()
      .describe(
        "Optional: true only when the comment is valid or partly_valid, it is not_addressed or partly_addressed, a person's reply on the thread promises to fix it later (a named ticket or a follow-up pull request), and you accept that. A later fix in this repository is reasonable only for a non-critical issue: never for a real bug, a security problem or possible data loss. A fix that cannot be made in this pull request's repository, because it belongs in another repository, is always a reasonable later fix, at any severity: then also give that repository in fixRepo. In every other case it is false.",
      ),
    fixRepo: z
      .string()
      .nullable()
      .optional()
      .describe(
        "Optional, only with deferred true: when the fix cannot be made in this pull request's repository, the other repository it belongs in, as 'owner/name'. In every other case it is null.",
      ),
    sameAs: buildSameAsField(z).describe(
      "The refs of the other threads in the 'Review threads' section that describe the same defect as this one (e.g. two reviewers making the same point). An empty list when there are none.",
    ),
  });
}

/**
 * SAME ISSUE (docs/CLAUDE-REVIEW.md § Same issue): refs the model says describe the same defect. Never
 * required and no `.max()` — a stray entry must never reject the whole submit call; the server keeps
 * only refs it sent (claude-review/same-issue.ts) and caps the list.
 */
function buildSameAsField(z: ZodNs) {
  return z.array(z.string()).nullable().optional();
}

export type SubmitReviewShape = ReturnType<typeof buildBaseReviewShape>;
// The payload as the base shape types it, plus the two library fields a docs run may carry (raw:
// the manager validates them against the library before anything is stored).
type BaseSubmitReviewPayload = Zod.infer<Zod.ZodObject<SubmitReviewShape>>;
export type SubmitReviewPayload = Omit<BaseSubmitReviewPayload, 'findings'> & {
  findings: Array<BaseSubmitReviewPayload['findings'][number] & { docRefs?: unknown }>;
  docReferences?: unknown;
  // An open-points run's report (raw: the manager checks every ref against what it sent).
  openPoints?: unknown;
  // A push-summary run's summary (raw: the manager cleans and clips it).
  pushSummary?: unknown;
};

/** The raw shape `tool()` wants, built from the runtime's zod. */
export async function submitReviewShape(opts: { docs?: boolean; openPoints?: boolean; pushSummary?: boolean } = {}): Promise<ReturnType<typeof buildSubmitReviewShape>> {
  return buildSubmitReviewShape(await loadZod(), opts);
}

/** The assembled object schema, for validation. */
export async function submitReviewSchema(): Promise<
  Zod.ZodObject<SubmitReviewShape>
> {
  const z = await loadZod();
  return z.object(buildBaseReviewShape(z));
}
