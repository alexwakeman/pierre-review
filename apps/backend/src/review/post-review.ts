import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { limnSeverityLead, severityForPostedFinding } from '@pierre-review/shared';
import type {
  ClaudeFinding,
  ClaudeFindingSeverity,
  ClaudeReviewVerdict,
  PostReviewComment,
  PostReviewPrComment,
  PostReviewPreview,
} from '@pierre-review/shared';
import { ghRestGet, ghRestPost } from '../github/client.js';
import { limnWrite, type WriteOrigin } from '../github/write-origin.js';
import { localPrDiff } from './clone-manager.js';
import {
  type AnchorIndex,
  buildAnchorIndex,
  fallbackAnchor,
  isFindingAnchored,
  splitDiffByFile,
} from '../github/diff-anchor.js';

const execFileAsync = promisify(execFile);

// The pure unified-diff anchoring helpers now live in github/diff-anchor.ts (so
// they're reusable by the on-demand PR write-action paths). Re-export them here
// so existing importers (agent.ts, routing.ts, claude-review.ts, the review
// tests) keep their `./post-review.js` import path unchanged.
export {
  type AnchorIndex,
  type FileAnchors,
  type FileDiff,
  buildAnchorIndex,
  buildFileAnchors,
  extractHunk,
  fallbackAnchor,
  HUNK_RE,
  isFindingAnchored,
  splitDiffByFile,
} from '../github/diff-anchor.js';

// Drop files matched by `isNoise` (lockfiles/generated) from the diff, returning
// the stripped diff + the excluded paths (recorded on the run).
export function stripNoiseFromDiff(
  diff: string,
  isNoise: (path: string) => boolean,
): { diff: string; excluded: string[] } {
  const kept: string[] = [];
  const excluded: string[] = [];
  for (const seg of splitDiffByFile(diff)) {
    if (isNoise(seg.path)) excluded.push(seg.path);
    else kept.push(seg.text);
  }
  return { diff: kept.join('\n'), excluded };
}

// Truncate a (noise-stripped) unified diff to roughly `maxChars`, cutting only at
// whole-FILE boundaries (never mid-hunk), for the PROMPT only — routing + anchoring
// keep the full diff. Whole file segments are kept in order until the next one would
// blow the budget; the rest are reported as omitted. The first file is always kept
// (even if it alone exceeds the budget), so a single huge file still gets reviewed.
export function capDiff(
  diff: string,
  maxChars: number,
): { diff: string; capped: boolean; omittedFiles: string[]; totalBytes: number } {
  const totalBytes = diff.length;
  if (totalBytes <= maxChars) {
    return { diff, capped: false, omittedFiles: [], totalBytes };
  }
  const segs = splitDiffByFile(diff);
  const kept: string[] = [];
  const omittedFiles: string[] = [];
  let used = 0;
  for (const seg of segs) {
    const cost = seg.text.length + 1; // +1 for the '\n' join
    if (kept.length === 0 || used + cost <= maxChars) {
      kept.push(seg.text);
      used += cost;
    } else {
      omittedFiles.push(seg.path);
    }
  }
  return {
    diff: kept.join('\n'),
    capped: omittedFiles.length > 0,
    omittedFiles,
    totalBytes,
  };
}

// Appended to a comment placed on a fallback line, so PR readers know the inline
// position is approximate (the finding's real line isn't part of this diff).
export const FALLBACK_ANCHOR_NOTE =
  '_The line this refers to isn’t part of the PR’s diff, so it’s anchored to the file’s first change._';

// The wire-facing preview plus the ids of the findings that became INLINE comments
// (so a successful post can stamp exactly those; PR-level comments are stamped
// separately, each with its own comment id).
export interface BuiltReview {
  preview: PostReviewPreview;
  inlineFindingIds: number[];
}

// Build the GitHub review payload from the user's authored body/verdict plus the
// findings they ticked. Each ticked finding is routed:
//   • anchorable on its own line              → inline comment on that line
//   • unanchored but its file IS in the diff  → inline comment on the file's first
//                                                change (with a note)
//   • its file is NOT in the diff             → a standalone PR-level comment (so a
//                                                deep review's finding on an unchanged
//                                                file still posts, marked accordingly)
export function buildReview(input: {
  commitId: string;
  body: string;
  event: ClaudeReviewVerdict;
  includedFindings: ClaudeFinding[];
  diff: string;
}): BuiltReview {
  const index = buildAnchorIndex(input.diff);
  const comments: PostReviewComment[] = [];
  const prComments: PostReviewPrComment[] = [];
  const inlineFindingIds: number[] = [];
  for (const f of input.includedFindings) {
    if (f.line != null && isFindingAnchored(index, f.path, f.line, f.side)) {
      comments.push({
        path: f.path,
        line: f.line,
        side: f.side,
        body: findingCommentBody(f),
      });
      inlineFindingIds.push(f.id);
      continue;
    }
    // The finding's own line isn't an addable diff position — anchor it to the
    // file's first change (added preferred) so it can still post inline. When the
    // file itself isn't in the diff there's no diff line to attach to, so it posts
    // as a standalone PR-level comment marked as outside the PR's diff.
    const fb = fallbackAnchor(index, f.path);
    if (fb) {
      comments.push({
        path: f.path,
        line: fb.line,
        side: fb.side,
        body: findingCommentBody(f, { fallbackNote: true }),
      });
      inlineFindingIds.push(f.id);
    } else {
      prComments.push({ findingId: f.id, path: f.path, body: prLevelFindingBody(f) });
    }
  }
  return {
    preview: {
      commitId: input.commitId,
      body: input.body,
      event: input.event,
      comments,
      prComments,
    },
    inlineFindingIds,
  };
}

// The hidden provenance stamp on EVERY finding comment Limn posts (inline or PR-level). It is how
// a later review tells its own comments from other reviewers' (db/review-threads-for-review.ts
// `isLimnPostedComment`, together with the author being the account's own login — Limn posts as
// the reader, so neither fact alone is enough). It survives an edit on GitHub, which the old
// text-prefix match did not. The `pierre:claude-review` prefix is deliberate: it is also the
// 'pierre' fingerprint (sync/review-fingerprint.ts). ⚠ The spelling is permanent once posted.
export const FINDING_COMMENT_MARKER = '<!-- pierre:claude-review-finding v=1 -->';

// A finding's inline comment body: the user's reworded text if they wrote one,
// else Claude's wording — with an optional fenced ```suggestion block appended
// (GitHub renders it as an applyable suggestion). Takes a minimal shape so it
// works for both the wire ClaudeFinding and a raw DB row.
//
// `fallbackNote` is set when the comment is posted on a fallback line (the
// finding's real line isn't in the diff). Then we (a) append FALLBACK_ANCHOR_NOTE
// and (b) render any suggestion as a PLAIN code block rather than ```suggestion —
// an applyable suggestion on the wrong line would offer to corrupt that line.
//
// `storyLead` is a USER-STORY finding's first line ("FIN-1040 · AC2 (partly met): <criterion>",
// shared `storyCommentLead`). It is not stored in the body — on screen the card sits under its
// story — so it is added HERE, the one place every story comment is built (single post and Submit
// review alike), and GitHub still names the story.
//
// `severity` LEADS the comment as a bold word on its own line ("**Warning**", shared
// `limnSeverityLead`, read through the grader seam `severityForPostedFinding`); absent / praise ⇒
// no lead. `opts.tag` rides that line after a " · " (a provider name on a paired post).
export function findingCommentBody(
  f: {
    body: string;
    editedBody: string | null;
    suggestion: string | null;
    storyLead?: string | null;
    severity?: ClaudeFindingSeverity | null;
  },
  opts?: { fallbackNote?: boolean; footer?: string | null; tag?: string | null },
): string {
  const body = f.editedBody && f.editedBody.trim() ? f.editedBody : f.body;
  const lead = limnSeverityLead(severityForPostedFinding(f), { tag: opts?.tag });
  const parts = [lead, f.storyLead, body].filter((p): p is string => p != null && p.trim() !== '');
  if (f.suggestion && f.suggestion.trim()) {
    parts.push(
      opts?.fallbackNote
        ? `\`\`\`\n${f.suggestion}\n\`\`\``
        : `\`\`\`suggestion\n${f.suggestion}\n\`\`\``,
    );
  }
  if (opts?.fallbackNote) parts.push(FALLBACK_ANCHOR_NOTE);
  if (opts?.footer) parts.push(opts.footer);
  // Every inline finding comment opens a review thread; it tells people their replies are read.
  // Only here (the thread's FIRST comment) — Limn's later replies in the thread never carry it.
  parts.push(THREAD_REPLY_NOTE);
  parts.push(FINDING_COMMENT_MARKER);
  return parts.join('\n\n');
}

/** The last visible line of every inline finding comment (the first comment of a Limn thread). */
export const THREAD_REPLY_NOTE = '_Replies will be picked up in the next Ensemble check._';

// Note appended to a PR-level comment, so readers know the referenced code is NOT
// part of this PR's changes (it can't be an inline comment — there's no diff line).
export const OUTSIDE_DIFF_NOTE =
  '_This refers to a file that isn’t part of this PR’s diff, so it’s posted as a PR-level comment rather than inline._';

// Body for a finding posted as a standalone PR-level (issue) comment. Since it
// isn't attached to a diff line, prefix the file (and line, if known) for context,
// then the finding text (the user's reword if any, else Claude's), and append a note
// that it's outside the PR's diff. Any suggestion renders as a PLAIN code block — an
// applyable ```suggestion only makes sense on a real diff line.
// A finding with NO file (`path` blank — a LEGACY user-story finding about the whole change, made
// by PR reviews before the ticket review split off) is about the PR, not about a file outside it: it
// carries neither the file line nor the outside-the-diff note.
//
// With a labelled `severity` the first line is the severity lead carrying the file reference
// ("**Warning** · `src/x.ts:42`", shared `limnSeverityLead`); without one it is the bare bold
// reference as before. `posted-state.ts` matches on the backticked `path:line`, which both carry.
export function prLevelFindingBody(f: {
  path: string;
  line: number | null;
  body: string;
  editedBody: string | null;
  suggestion: string | null;
  storyLead?: string | null;
  severity?: ClaudeFindingSeverity | null;
}, opts?: { outsideDiffNote?: boolean; footer?: string | null; tag?: string | null }): string {
  const body = f.editedBody && f.editedBody.trim() ? f.editedBody : f.body;
  const hasPath = f.path.trim() !== '';
  const ref = f.line != null ? `${f.path}:${f.line}` : f.path;
  const lead = limnSeverityLead(severityForPostedFinding(f), { tag: opts?.tag, ref: hasPath ? `\`${ref}\`` : null });
  // The severity lead comes FIRST; then a story finding's lead, so the comment names the story.
  const parts = (
    lead != null ? [lead, f.storyLead, body] : [f.storyLead, hasPath ? `**\`${ref}\`**` : null, body]
  ).filter(
    (p): p is string => p != null && p.trim() !== '',
  );
  if (f.suggestion && f.suggestion.trim()) {
    parts.push(`\`\`\`\n${f.suggestion}\n\`\`\``);
  }
  if (hasPath && opts?.outsideDiffNote !== false) parts.push(OUTSIDE_DIFF_NOTE);
  if (opts?.footer) parts.push(opts.footer);
  parts.push(FINDING_COMMENT_MARKER);
  return parts.join('\n\n');
}

interface GhPull {
  head: { sha: string };
  base: { ref: string };
}

// The PR's current head SHA (to detect head-moved before posting).
export async function fetchCurrentHeadSha(
  owner: string,
  name: string,
  prNumber: number,
): Promise<string> {
  const pull = await ghRestGet<GhPull>(`/repos/${owner}/${name}/pulls/${prNumber}`);
  return pull.head.sha;
}

// The PR's unified diff, via the gh CLI (matches GitHub's 3-dot view and reuses
// the gh auth/SSO already required by the app). Bounded so a huge PR can't hang.
export async function fetchPrDiff(
  owner: string,
  name: string,
  prNumber: number,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'gh',
      ['pr', 'diff', String(prNumber), '--repo', `${owner}/${name}`],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
    );
    return stdout;
  } catch (err) {
    // GitHub will not serve a diff over 20,000 lines (HTTP 406 `too_large`). Compute the same
    // diff from the local clone instead; a diff that size takes the deep (checkout) route anyway.
    if (!isDiffTooLarge(err)) throw err;
    const pull = await ghRestGet<GhPull>(`/repos/${owner}/${name}/pulls/${prNumber}`);
    return localPrDiff(owner, name, prNumber, pull.base.ref, pull.head.sha);
  }
}

/** GitHub's "the diff exceeded the maximum number of lines" refusal, as `gh` reports it. */
export function isDiffTooLarge(err: unknown): boolean {
  const e = err as { message?: unknown; stderr?: unknown } | null;
  const text = `${String(e?.message ?? '')}\n${String(e?.stderr ?? '')}`;
  return /too_large|exceeded the maximum number of lines|HTTP 406/i.test(text);
}

interface GhReviewResponse {
  id: number;
  html_url?: string;
}

// POST a single PR review with inline comments + body + verdict. Inline comments
// REQUIRE this REST endpoint. `commit_id` pins the review to the head SHA.
export async function submitGithubReview(input: {
  owner: string;
  name: string;
  prNumber: number;
  commitId: string;
  body: string;
  event: ClaudeReviewVerdict;
  comments: PostReviewComment[];
}, origin: WriteOrigin): Promise<{ reviewId: string }> {
  return limnWrite(
    origin,
    'review',
    { prNumber: input.prNumber },
    async () => {
      const res = await ghRestPost<GhReviewResponse>(
        `/repos/${input.owner}/${input.name}/pulls/${input.prNumber}/reviews`,
        {
          commit_id: input.commitId,
          body: input.body,
          event: input.event,
          comments: input.comments.map((c) => ({
            path: c.path,
            line: c.line,
            side: c.side,
            body: c.body,
          })),
        },
      );
      return { reviewId: String(res.id) };
    },
    (r) => ({ githubDatabaseId: r.reviewId }),
  );
}

// A review as GitHub's `GET /repos/{o}/{r}/pulls/{n}/reviews` lists it (the fields the read-back
// matches on).
export interface ListedReview {
  id: number;
  commit_id: string | null;
  body: string | null;
  state: string;
  submitted_at?: string | null;
}

/**
 * Did a review POST that FAILED land anyway? Pure: the newest listed review at `commitId` whose body
 * is exactly the one we sent (line endings and outer whitespace aside — it ends in Limn's marker,
 * which carries a per-attempt nonce, so an earlier review can never match) and that was submitted no earlier than `sinceMs` less a minute of clock skew. null = not found.
 *
 * ⚠ GitHub can answer a review POST with an error AND create the review: on PR 4 of
 * FINCO/ledger-metric-template a 422 "An internal error occurred, please try again." came back for a
 * review GitHub had already published, the run was recorded as a failure, and the reader posted
 * the same comment again by hand.
 */
export function findLandedReviewIn(
  listed: readonly ListedReview[],
  want: { commitId: string; body: string; sinceMs: number },
): string | null {
  const body = normBody(want.body);
  const floor = want.sinceMs - 60_000;
  let best: ListedReview | null = null;
  for (const r of listed) {
    if (r.state === 'PENDING' || r.commit_id !== want.commitId) continue;
    if (normBody(r.body ?? '') !== body) continue;
    const at = r.submitted_at != null ? Date.parse(r.submitted_at) : NaN;
    if (!Number.isFinite(at) || at < floor) continue;
    if (best == null || r.id > best.id) best = r;
  }
  return best != null ? String(best.id) : null;
}

/** Every review on the PR, oldest first (paged, bounded). */
export async function fetchPrReviews(owner: string, name: string, prNumber: number): Promise<ListedReview[]> {
  const out: ListedReview[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const rows = await ghRestGet<ListedReview[]>(
      `/repos/${owner}/${name}/pulls/${prNumber}/reviews?per_page=100&page=${page}`,
    );
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}

// One inline comment of a submitted review, as GitHub's
// `GET /repos/{o}/{r}/pulls/{n}/reviews/{review_id}/comments` returns it (the fields we match on).
export interface SubmittedReviewComment {
  id: number;
  path: string;
  line: number | null;
  original_line?: number | null;
  side?: 'LEFT' | 'RIGHT' | null;
  body: string;
}

// The inline comments GitHub created for ONE submitted review, oldest first. Paged (100 a page,
// bounded), under the same token the review was posted with.
export async function fetchReviewComments(
  owner: string,
  name: string,
  prNumber: number,
  reviewId: string,
): Promise<SubmittedReviewComment[]> {
  const out: SubmittedReviewComment[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const rows = await ghRestGet<SubmittedReviewComment[]>(
      `/repos/${owner}/${name}/pulls/${prNumber}/reviews/${encodeURIComponent(reviewId)}/comments?per_page=100&page=${page}`,
    );
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}

const normBody = (t: string): string => t.replace(/\r\n?/g, '\n').trim();

/**
 * Pair each comment we SENT in a review with the comment GitHub CREATED for it. Pure and
 * deterministic: a returned comment pairs only when its file AND its body (line endings and outer
 * whitespace aside) are the sent one's — Limn's bodies carry the finding text and the marker, so
 * that is nearly always unique. Line + side break a tie first; then GitHub's creation order (its
 * ids ascend in submission order) pairs identical comments in the order they were sent. A sent
 * comment with no such partner is left out (no id is ever guessed).
 */
export function matchReviewComments(
  sent: ReadonlyArray<{ findingId: number; path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }>,
  returned: readonly SubmittedReviewComment[],
): { findingId: number; commentId: string }[] {
  const pool = [...returned].sort((a, b) => a.id - b.id);
  const used = new Set<number>();
  const pick = (i: number, exact: boolean): SubmittedReviewComment | undefined => {
    const c = sent[i]!;
    const body = normBody(c.body);
    return pool.find(
      (r) =>
        !used.has(r.id) &&
        r.path === c.path &&
        normBody(r.body ?? '') === body &&
        (!exact || ((r.line === c.line || r.original_line === c.line) && (r.side == null || r.side === c.side))),
    );
  };
  const out = new Map<number, string>();
  // Pass 1: file + body + line/side. Pass 2: file + body alone (GitHub may report a moved line).
  for (const exact of [true, false]) {
    for (let i = 0; i < sent.length; i += 1) {
      if (out.has(i)) continue;
      const r = pick(i, exact);
      if (r) {
        used.add(r.id);
        out.set(i, String(r.id));
      }
    }
  }
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([i, commentId]) => ({ findingId: sent[i]!.findingId, commentId }));
}

interface GhCommentResponse {
  id: number;
  html_url?: string;
  /** The review GitHub wraps a standalone comment in (Limn's wrapper). */
  pull_request_review_id?: number | null;
}

// Post a SINGLE standalone inline review comment (not part of a review draft).
// `commit_id` pins it to the head SHA; the line must be addable on that side.
export async function submitGithubComment(input: {
  owner: string;
  name: string;
  prNumber: number;
  commitId: string;
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  body: string;
}, origin: WriteOrigin): Promise<{ commentId: string }> {
  let reviewDatabaseId: number | null = null;
  return limnWrite(
    origin,
    'review_comment',
    { prNumber: input.prNumber },
    async () => {
      const res = await ghRestPost<GhCommentResponse>(
        `/repos/${input.owner}/${input.name}/pulls/${input.prNumber}/comments`,
        {
          body: input.body,
          commit_id: input.commitId,
          path: input.path,
          line: input.line,
          side: input.side,
        },
      );
      reviewDatabaseId = res.pull_request_review_id ?? null;
      return { commentId: String(res.id) };
    },
    (r) => ({ githubDatabaseId: r.commentId, reviewDatabaseId }),
  );
}

interface GhIssueCommentResponse {
  id: number;
  html_url?: string;
}

// Post a SINGLE standalone PR-level (issue) comment. Used for an unanchored finding
// the user chooses to post individually rather than forcing it onto a diff line.
// Issue comments aren't pinned to a commit or a line, so there's no commit_id/side.
export async function submitGithubIssueComment(input: {
  owner: string;
  name: string;
  prNumber: number;
  body: string;
}, origin: WriteOrigin): Promise<{ commentId: string }> {
  return limnWrite(
    origin,
    'pr_comment',
    { prNumber: input.prNumber },
    async () => {
      const res = await ghRestPost<GhIssueCommentResponse>(
        `/repos/${input.owner}/${input.name}/issues/${input.prNumber}/comments`,
        { body: input.body },
      );
      return { commentId: String(res.id) };
    },
    (r) => ({ githubDatabaseId: r.commentId }),
  );
}
