// Per-account GitHub WRITE actions — the data-plane for the PR write features
// (reply / resolve / comment / approve / inline comment / fetch files). Every
// function takes the owning account's token as its FIRST argument and goes
// through the per-account client factories (getGraphqlClientFor / ghRestGetFor /
// ghRestPostFor) — NEVER the gh-CLI wrappers, so these work in cloud too.
//
// GraphQL note: @octokit/graphql RESERVES the variable name `query`. The
// operation-variable here is named `input` / etc., never `query`.

import type {
  MergeMethod,
  ReactionContent,
  ReactionGroupSummary,
} from '@pierre-review/shared';
import {
  getGraphqlClientFor,
  ghRestGetDiffStatus,
  ghRestGetFor,
  ghRestPatchStatus,
  ghRestPostFor,
  ghRestPostNoContent,
  ghRestPutStatus,
} from './client.js';
import type { GqlCheckContext, GqlReactionGroup } from './queries.js';
import { checkContextState } from './check-context-state.js';
import { isLimnStatusContext, rollupStateWithoutLimn } from '@pierre-review/shared';
import { summariseReactionGroups, toGithubReactionContent } from './reactions.js';
import { limnWrite, type WriteOrigin } from './write-origin.js';

// ---- Review-thread reply (GraphQL) ----

interface AddReplyResponse {
  addPullRequestReviewThreadReply: {
    // `comment` is schema-NULLABLE (the GitHub SDL types it without `!`): GitHub
    // can return 200 + null on a partial success, so guard before dereferencing.
    comment: {
      id: string;
      databaseId: number | null;
      body: string;
      createdAt: string;
      url: string;
      author: { login: string } | null;
      // The review GitHub wraps the reply in (Limn's wrapper when Limn replies).
      pullRequestReview?: { fullDatabaseId: string | null } | null;
    } | null;
  };
}

const ADD_REPLY_MUTATION = /* GraphQL */ `
  mutation AddThreadReply($input: AddPullRequestReviewThreadReplyInput!) {
    addPullRequestReviewThreadReply(input: $input) {
      comment {
        id
        databaseId
        body
        createdAt
        url
        author {
          login
        }
        pullRequestReview {
          fullDatabaseId
        }
      }
    }
  }
`;

// Reply to an existing review thread (GraphQL). `threadNodeId` is the thread's
// GitHub node id (reviewThreads.githubNodeId).
export async function addReviewThreadReply(
  token: string,
  threadNodeId: string,
  body: string,
  origin: WriteOrigin,
): Promise<{
  nodeId: string;
  databaseId: number | null;
  body: string;
  createdAt: string;
  url: string;
  authorLogin: string | null;
  /** The review GitHub wrapped the reply in. */
  reviewDatabaseId: string | null;
}> {
  return limnWrite(
    origin,
    'reply',
    {},
    async () => {
      const gql = getGraphqlClientFor(token);
      const res = await gql<AddReplyResponse>(ADD_REPLY_MUTATION, {
        input: { pullRequestReviewThreadId: threadNodeId, body },
      });
      const c = res.addPullRequestReviewThreadReply.comment;
      if (!c) {
        throw new Error(
          'GitHub returned no comment for the thread reply (the reply may still have posted)',
        );
      }
      return {
        nodeId: c.id,
        databaseId: c.databaseId,
        body: c.body,
        createdAt: c.createdAt,
        url: c.url,
        authorLogin: c.author?.login ?? null,
        reviewDatabaseId: c.pullRequestReview?.fullDatabaseId ?? null,
      };
    },
    (r) => ({ githubNodeId: r.nodeId, githubDatabaseId: r.databaseId, reviewDatabaseId: r.reviewDatabaseId }),
  );
}

// ---- Resolve / unresolve a review thread (GraphQL) ----

// `thread` is schema-NULLABLE on both payloads — guard before reading isResolved.
interface ResolveResponse {
  resolveReviewThread: { thread: { isResolved: boolean } | null };
}
interface UnresolveResponse {
  unresolveReviewThread: { thread: { isResolved: boolean } | null };
}

const RESOLVE_MUTATION = /* GraphQL */ `
  mutation ResolveThread($input: ResolveReviewThreadInput!) {
    resolveReviewThread(input: $input) {
      thread {
        isResolved
      }
    }
  }
`;

const UNRESOLVE_MUTATION = /* GraphQL */ `
  mutation UnresolveThread($input: UnresolveReviewThreadInput!) {
    unresolveReviewThread(input: $input) {
      thread {
        isResolved
      }
    }
  }
`;

// Resolve (resolved=true) or unresolve (resolved=false) a review thread.
export async function setReviewThreadResolved(
  token: string,
  threadNodeId: string,
  resolved: boolean,
  origin: WriteOrigin,
): Promise<{ isResolved: boolean }> {
  return limnWrite(origin, 'resolve', {}, () => setThreadResolvedNow(token, threadNodeId, resolved), () => ({
    githubNodeId: threadNodeId,
    detail: resolved ? 'resolved' : 'unresolved',
  }));
}

async function setThreadResolvedNow(token: string, threadNodeId: string, resolved: boolean): Promise<{ isResolved: boolean }> {
  const gql = getGraphqlClientFor(token);
  if (resolved) {
    const res = await gql<ResolveResponse>(RESOLVE_MUTATION, {
      input: { threadId: threadNodeId },
    });
    const t = res.resolveReviewThread.thread;
    if (!t) throw new Error('GitHub returned no thread for resolve');
    return { isResolved: t.isResolved };
  }
  const res = await gql<UnresolveResponse>(UNRESOLVE_MUTATION, {
    input: { threadId: threadNodeId },
  });
  const t = res.unresolveReviewThread.thread;
  if (!t) throw new Error('GitHub returned no thread for unresolve');
  return { isResolved: t.isResolved };
}

// ---- Issue-level (PR) comment (REST) ----

interface RestIssueComment {
  node_id: string;
  id: number;
  body: string;
  created_at: string;
  html_url: string;
  user: { login: string } | null;
}

// Post a new issue-level (general PR) comment. A PR is an issue for the comments
// endpoint, so `number` is the PR number.
export async function addIssueComment(
  token: string,
  owner: string,
  name: string,
  number: number,
  body: string,
  origin: WriteOrigin,
): Promise<{
  nodeId: string;
  databaseId: number;
  body: string;
  createdAt: string;
  url: string;
  authorLogin: string | null;
}> {
  return limnWrite(
    origin,
    'pr_comment',
    { prNumber: number },
    async () => {
      const res = await ghRestPostFor<RestIssueComment>(
        token,
        `/repos/${owner}/${name}/issues/${number}/comments`,
        { body },
      );
      return {
        nodeId: res.node_id,
        databaseId: res.id,
        body: res.body,
        createdAt: res.created_at,
        url: res.html_url,
        authorLogin: res.user?.login ?? null,
      };
    },
    (r) => ({ githubNodeId: r.nodeId, githubDatabaseId: r.databaseId }),
  );
}

// ---- Hide a PR comment as RESOLVED (GraphQL minimizeComment) ----

interface MinimizeResponse {
  minimizeComment: { minimizedComment: { isMinimized: boolean } | null } | null;
}

const MINIMIZE_MUTATION = /* GraphQL */ `
  mutation MinimizeComment($input: MinimizeCommentInput!) {
    minimizeComment(input: $input) {
      minimizedComment {
        isMinimized
      }
    }
  }
`;

/**
 * Hide an issue-level (PR) comment as RESOLVED — GitHub's nearest thing to resolving a thread for a
 * comment that has none (a Limn finding posted as a PR comment). `commentNodeId` is the comment's
 * node id (pr_comments.github_node_id); with only its numeric id, pass `lookup` and it is read first.
 */
export async function minimizeIssueComment(
  token: string,
  target: { nodeId: string } | { owner: string; name: string; databaseId: string },
  origin: WriteOrigin,
): Promise<{ isMinimized: boolean }> {
  let nodeId: string;
  if ('nodeId' in target) {
    nodeId = target.nodeId;
  } else {
    const c = await ghRestGetFor<{ node_id: string }>(token, `/repos/${target.owner}/${target.name}/issues/comments/${target.databaseId}`);
    nodeId = c.node_id;
  }
  return limnWrite(
    origin,
    'resolve',
    {},
    async () => {
      const gql = getGraphqlClientFor(token);
      const res = await gql<MinimizeResponse>(MINIMIZE_MUTATION, { input: { subjectId: nodeId, classifier: 'RESOLVED' } });
      const m = res.minimizeComment?.minimizedComment;
      if (!m) throw new Error('GitHub returned no comment for the hide.');
      return { isMinimized: m.isMinimized };
    },
    () => ({ githubNodeId: nodeId, detail: 'minimized' }),
  );
}

// ---- Submit a PR review (REST) ----

interface RestReview {
  id: number;
  node_id: string | null;
  state: string;
  body: string;
  submitted_at: string | null;
  html_url: string;
  user: { login: string } | null;
}

// ---- Withdraw approval: the viewer's own latest DECISIVE review, and its dismissal ----

/** A review that decides the viewer's standing (a COMMENTED one never changes it). */
const DECISIVE_REVIEW_STATES = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);
const REVIEW_PAGES_MAX = 10;

export interface ViewerReview {
  databaseId: number;
  nodeId: string | null;
  state: string;
  body: string;
  submittedAt: string;
}

/**
 * The viewer's LATEST decisive review on a PR, read LIVE (REST, oldest first, 100 per page, at most
 * REVIEW_PAGES_MAX pages). null when the viewer has none. Its `state` is GitHub's
 * (APPROVED / CHANGES_REQUESTED / DISMISSED); only an APPROVED one can be withdrawn.
 */
export async function fetchViewerLatestDecisiveReview(
  token: string,
  owner: string,
  name: string,
  number: number,
  viewerLogin: string,
): Promise<ViewerReview | null> {
  const login = viewerLogin.toLowerCase();
  let latest: ViewerReview | null = null;
  for (let page = 1; page <= REVIEW_PAGES_MAX; page += 1) {
    const rows = await ghRestGetFor<RestReview[]>(
      token,
      `/repos/${owner}/${name}/pulls/${number}/reviews?per_page=100&page=${page}`,
    );
    for (const r of rows) {
      if (r.user?.login?.toLowerCase() !== login || !DECISIVE_REVIEW_STATES.has(r.state)) continue;
      latest = {
        databaseId: r.id,
        nodeId: r.node_id,
        state: r.state,
        body: r.body ?? '',
        submittedAt: r.submitted_at ?? new Date().toISOString(),
      };
    }
    if (rows.length < 100) break;
  }
  return latest;
}

/** GitHub's own words from an error body: `message`, plus any `errors[].message`. */
export function githubErrorMessage(json: unknown, text: string): string {
  const j = (json ?? {}) as { message?: unknown; errors?: Array<{ message?: unknown } | string> };
  const parts: string[] = [];
  if (typeof j.message === 'string' && j.message.trim()) parts.push(j.message.trim());
  for (const e of Array.isArray(j.errors) ? j.errors : []) {
    const m = typeof e === 'string' ? e : typeof e?.message === 'string' ? e.message : null;
    if (m && m.trim() && !parts.includes(m.trim())) parts.push(m.trim());
  }
  return parts.length > 0 ? parts.join(' ') : text.slice(0, 300);
}

/**
 * Dismiss one review (REST `PUT …/reviews/{id}/dismissals`; GitHub requires a message, and shows it
 * on the PR's timeline). Never throws on a non-2xx: GitHub refuses with 403 (branch protection
 * restricts who may dismiss) or 422 (not dismissable), and the caller shows its words.
 */
export async function dismissPrReview(
  token: string,
  owner: string,
  name: string,
  number: number,
  reviewId: number,
  message: string,
  origin: WriteOrigin,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  return limnWrite(
    origin,
    'dismiss',
    { prNumber: number },
    async (): Promise<{ ok: true } | { ok: false; status: number; message: string }> => {
      const res = await ghRestPutStatus(token, `/repos/${owner}/${name}/pulls/${number}/reviews/${reviewId}/dismissals`, {
        message,
        event: 'DISMISS',
      });
      if (res.ok) return { ok: true };
      return { ok: false, status: res.status, message: githubErrorMessage(res.json, res.text) };
    },
    (r) => (r.ok ? { githubDatabaseId: reviewId } : { failed: r.message }),
  );
}

// Submit ONE PR review (inline comments + body + verdict) in a single call. The
// REST reviews endpoint is required for inline line comments. `commitId` pins the
// review to a head SHA so it 409s/422s if the head moved. `comments` are inline
// line comments folded into this one review.
export async function submitPrReview(
  token: string,
  owner: string,
  name: string,
  number: number,
  opts: {
    event: 'APPROVE' | 'COMMENT' | 'REQUEST_CHANGES';
    body?: string;
    commitId?: string;
    comments?: Array<{ path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }>;
  },
  origin: WriteOrigin,
): Promise<{
  databaseId: number;
  nodeId: string | null;
  state: string;
  body: string;
  submittedAt: string;
  url: string;
  authorLogin: string | null;
}> {
  return limnWrite(origin, 'review', { prNumber: number }, () => submitPrReviewNow(token, owner, name, number, opts), (r) => ({
    githubNodeId: r.nodeId,
    githubDatabaseId: r.databaseId,
  }));
}

async function submitPrReviewNow(
  token: string,
  owner: string,
  name: string,
  number: number,
  opts: Parameters<typeof submitPrReview>[4],
): Promise<Awaited<ReturnType<typeof submitPrReview>>> {
  const payload: Record<string, unknown> = { event: opts.event };
  if (opts.body !== undefined) payload.body = opts.body;
  if (opts.commitId !== undefined) payload.commit_id = opts.commitId;
  if (opts.comments && opts.comments.length > 0) {
    payload.comments = opts.comments.map((c) => ({
      path: c.path,
      line: c.line,
      side: c.side,
      body: c.body,
    }));
  }
  const res = await ghRestPostFor<RestReview>(
    token,
    `/repos/${owner}/${name}/pulls/${number}/reviews`,
    payload,
  );
  return {
    databaseId: res.id,
    nodeId: res.node_id,
    state: res.state,
    body: res.body,
    submittedAt: res.submitted_at ?? new Date().toISOString(),
    url: res.html_url,
    authorLogin: res.user?.login ?? null,
  };
}

// ---- Standalone inline review comment (REST) ----

interface RestPullComment {
  id: number;
  node_id: string;
  html_url: string;
  /** The review GitHub wraps a standalone comment in. */
  pull_request_review_id?: number | null;
}

// Post a SINGLE standalone inline review comment (not part of a review draft),
// committed immediately. `commitId` pins it to the head SHA; the line must be
// addable on that side.
export async function postInlineComment(
  token: string,
  owner: string,
  name: string,
  number: number,
  opts: { commitId: string; path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string },
  origin: WriteOrigin,
): Promise<{ databaseId: number; nodeId: string; url: string }> {
  let reviewDatabaseId: number | null = null;
  return limnWrite(
    origin,
    'review_comment',
    { prNumber: number },
    async () => {
      const res = await ghRestPostFor<RestPullComment>(
        token,
        `/repos/${owner}/${name}/pulls/${number}/comments`,
        {
          body: opts.body,
          commit_id: opts.commitId,
          path: opts.path,
          line: opts.line,
          side: opts.side,
        },
      );
      reviewDatabaseId = res.pull_request_review_id ?? null;
      return { databaseId: res.id, nodeId: res.node_id, url: res.html_url };
    },
    (r) => ({ githubNodeId: r.nodeId, githubDatabaseId: r.databaseId, reviewDatabaseId }),
  );
}

// ---- Per-file diff patches (REST, paginated) ----

interface RestPullFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  blob_url: string;
  sha: string;
}

// Fetch the PR's per-file diff patches, paginating by hand (per_page=100). Models
// the hand-paginated loop on sync/commit-files.ts. Stops once a page returns < 100
// files (definitively the last page) or once we've collected more than `cap`
// files. `truncated` is true iff there are more files than we return — either
// because a fetched page pushed us past `cap`, or because the last full page was
// exactly at `cap` AND a subsequent page returned more (handled naturally: we
// only break on a short page or on overflow, so a trailing full page is always
// followed by another fetch).
export async function fetchPrFilesWithPatch(
  token: string,
  owner: string,
  name: string,
  number: number,
  cap = 100,
): Promise<{ files: RestPullFile[]; truncated: boolean }> {
  const files: RestPullFile[] = [];
  let truncated = false;
  let page = 1;
  // GitHub caps per_page at 100 for this endpoint.
  const perPage = 100;
  for (;;) {
    const pageFiles = await ghRestGetFor<RestPullFile[]>(
      token,
      `/repos/${owner}/${name}/pulls/${number}/files?per_page=${perPage}&page=${page}`,
    );
    files.push(...pageFiles);
    if (files.length > cap) {
      // We have strictly more than the cap → there's at least one extra file.
      truncated = true;
      files.length = cap;
      break;
    }
    if (pageFiles.length < perPage) {
      // Short page: this is the last page, nothing beyond it.
      break;
    }
    // A full page came back and we're still at/under the cap. Keep going; the
    // next page's result decides whether more files exist beyond the cap.
    page += 1;
  }
  return { files, truncated };
}

// ---- PR head SHA (REST) ----

interface RestPull {
  head: { sha: string };
}

// The PR's current head SHA (to pin a posted review/comment to, and to detect a
// head-moved race).
export async function fetchHeadShaFor(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<string> {
  const pull = await ghRestGetFor<RestPull>(
    token,
    `/repos/${owner}/${name}/pulls/${number}`,
  );
  return pull.head.sha;
}

// ---- AI Fix: PR head/fork info, unified diff, open PR (all per-account) ----

interface RestPullFull {
  head: {
    sha: string;
    ref: string;
    repo: { full_name: string } | null;
  };
  base: { ref: string; repo: { full_name: string } };
  maintainer_can_modify: boolean;
}

// Full head/fork metadata for a PR. `isFork` is true when the head repo differs from
// the base repo; combined with `maintainer_can_modify` it tells the fixer whether the
// PR's own head branch can be pushed to (else it must open a new branch in the base
// repo). head.repo can be null when a fork was deleted — treated as a fork.
export async function fetchPrHeadInfo(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<{
  headSha: string;
  headRef: string;
  headRepoFullName: string;
  isFork: boolean;
  maintainerCanModify: boolean;
  baseRef: string;
}> {
  const pull = await ghRestGetFor<RestPullFull>(
    token,
    `/repos/${owner}/${name}/pulls/${number}`,
  );
  const baseRepoFullName = pull.base.repo.full_name;
  const headRepoFullName = pull.head.repo?.full_name ?? baseRepoFullName;
  return {
    headSha: pull.head.sha,
    headRef: pull.head.ref,
    headRepoFullName,
    isFork: pull.head.repo == null || headRepoFullName !== baseRepoFullName,
    maintainerCanModify: pull.maintainer_can_modify,
    baseRef: pull.base.ref,
  };
}

// ---- Dependency automation: the PR as GitHub has it NOW (merge/dependency-automation.ts) ----

interface RestPullForAutomation extends RestPullFull {
  state: string;
  draft?: boolean;
  title: string;
  body: string | null;
  user: { login: string; type: string } | null;
  labels: Array<{ name: string }> | null;
}

export interface PrAutomationSnapshot {
  state: string;
  isDraft: boolean;
  headSha: string;
  headRef: string;
  /** The branch it merges into (the conflict run's merge target). */
  baseRef: string;
  isFork: boolean;
  title: string;
  body: string | null;
  authorLogin: string | null;
  labels: string[];
}

/** ONE `GET /pulls/{n}`: what the dependency automation re-checks before it writes (the head it
 *  pins, fork-ness, the author) and reads the update's size from (title + body). */
export async function fetchPrForAutomation(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<PrAutomationSnapshot> {
  const pull = await ghRestGetFor<RestPullForAutomation>(token, `/repos/${owner}/${name}/pulls/${number}`);
  const baseRepoFullName = pull.base.repo.full_name;
  const headRepoFullName = pull.head.repo?.full_name ?? baseRepoFullName;
  return {
    state: pull.state,
    isDraft: pull.draft === true,
    headSha: pull.head.sha,
    headRef: pull.head.ref,
    baseRef: pull.base.ref,
    isFork: pull.head.repo == null || headRepoFullName !== baseRepoFullName,
    title: pull.title,
    body: pull.body,
    authorLogin: pull.user?.login ?? null,
    labels: (pull.labels ?? []).map((l) => l.name),
  };
}

/** Replace a PR's description (REST PATCH `{ body }`). Renovate's rebase checkbox is ticked this
 *  way. Never throws on a non-2xx; the caller records GitHub's words. */
export async function updatePullRequestBody(
  token: string,
  owner: string,
  name: string,
  number: number,
  body: string,
  origin: WriteOrigin,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  return limnWrite(
    origin,
    'pr_body',
    { prNumber: number },
    async (): Promise<{ ok: true } | { ok: false; status: number; message: string }> => {
      const res = await ghRestPatchStatus(token, `/repos/${owner}/${name}/pulls/${number}`, { body });
      if (res.ok) return { ok: true };
      return { ok: false, status: res.status, message: githubErrorMessage(res.json, res.text) };
    },
    (r) => (r.ok ? {} : { failed: r.message }),
  );
}

/**
 * The tip of one BRANCH of a repository, or null when it does not exist (404) or cannot be read. A
 * deep review's related-repo rule 3 (review/claude-review/related-repos.ts): "a branch of the same
 * name, with no PR". Never throws. Each path segment is encoded on its own, so `feature/x` stays a
 * nested ref.
 */
export async function fetchBranchHeadSha(
  token: string,
  owner: string,
  name: string,
  branch: string,
): Promise<string | null> {
  const ref = branch.split('/').map(encodeURIComponent).join('/');
  try {
    const r = await ghRestGetFor<{ object?: { sha?: unknown } }>(
      token,
      `/repos/${owner}/${name}/git/ref/heads/${ref}`,
    );
    return typeof r?.object?.sha === 'string' && /^[0-9a-f]{40}$/.test(r.object.sha) ? r.object.sha : null;
  } catch {
    return null;
  }
}

interface RestPullMergeable {
  mergeable: boolean | null;
  mergeable_state: string;
  base: { ref: string; sha: string };
  head: { ref: string; label: string; sha: string; repo: { full_name: string } | null };
}

// GitHub's OWN mergeability for a PR — a NEAR-INSTANT trunk-conflict signal (one, or
// two, REST calls), read without cloning by the PR merge / update-branch routes
// (api/routes/prs.ts). GitHub computes `mergeable` asynchronously and can briefly return
// null; we retry once. The `compare` call adds behind/ahead counts + the trunk tip.
export async function fetchMergeability(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<{
  mergeable: boolean | null;
  mergeableState: string;
  baseRef: string;
  baseSha: string;
  behindBy: number;
  aheadBy: number;
}> {
  let pull = await ghRestGetFor<RestPullMergeable>(
    token,
    `/repos/${owner}/${name}/pulls/${number}`,
  );
  if (pull.mergeable === null) {
    await new Promise((r) => setTimeout(r, 600));
    pull = await ghRestGetFor<RestPullMergeable>(
      token,
      `/repos/${owner}/${name}/pulls/${number}`,
    );
  }

  const cmp = await compareBaseToHead(token, owner, name, pull);

  return {
    mergeable: pull.mergeable,
    mergeableState: pull.mergeable_state,
    baseRef: pull.base.ref,
    baseSha: cmp.baseSha ?? pull.base.sha,
    behindBy: cmp.behindBy,
    aheadBy: cmp.aheadBy,
  };
}

// The `GET /compare/base...head` half of the mergeability read, shared by `fetchMergeability`
// and `fetchPrMergeSnapshot` so the fork-qualification rule can't drift between them.
async function compareBaseToHead(
  token: string,
  owner: string,
  name: string,
  pull: {
    base: { ref: string };
    head: { ref: string; label: string; repo: { full_name: string } | null };
  },
): Promise<{ behindBy: number; aheadBy: number; baseSha: string | null }> {
  try {
    // For a fork the head must be qualified `owner:branch` (head.label); same-repo uses
    // the plain ref. Branch names with slashes are fine literal in the compare path.
    const headRef = pull.head.repo ? pull.head.label : pull.head.ref;
    const cmp = await ghRestGetFor<{
      behind_by: number;
      ahead_by: number;
      base_commit: { sha: string };
    }>(token, `/repos/${owner}/${name}/compare/${pull.base.ref}...${headRef}`);
    return {
      behindBy: cmp.behind_by ?? 0,
      aheadBy: cmp.ahead_by ?? 0,
      baseSha: cmp.base_commit?.sha ?? null,
    };
  } catch {
    /* compare is best-effort — the mergeable flag is the load-bearing part */
    return { behindBy: 0, aheadBy: 0, baseSha: null };
  }
}

export interface PrMergeSnapshot {
  headSha: string;
  headRef: string;
  headRepoFullName: string;
  isFork: boolean;
  maintainerCanModify: boolean;
  mergeable: boolean | null;
  mergeableState: string;
  baseRef: string;
  baseSha: string;
  behindBy: number;
  aheadBy: number;
}

interface RestPullSnapshot {
  mergeable: boolean | null;
  mergeable_state: string;
  maintainer_can_modify: boolean;
  base: { ref: string; sha: string; repo: { full_name: string } };
  head: { ref: string; label: string; sha: string; repo: { full_name: string } | null };
}

// Head info AND mergeability from ONE `GET /pulls/{n}`. `fetchPrHeadInfo` and
// `fetchMergeability` read strictly non-overlapping fields of the SAME payload, so a caller
// that needs both (the auto-merge watcher, on every intent on every tick) was paying two
// identical GETs — 750 wasted calls/hour at 25 intents against a 5k/hour budget. Both of the
// originals stay for their single-purpose callers.
export async function fetchPrMergeSnapshot(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<PrMergeSnapshot> {
  const path = `/repos/${owner}/${name}/pulls/${number}`;
  let pull = await ghRestGetFor<RestPullSnapshot>(token, path);
  // GitHub computes `mergeable` asynchronously and can briefly return null; retry once,
  // exactly as fetchMergeability does.
  if (pull.mergeable === null) {
    await new Promise((r) => setTimeout(r, 600));
    pull = await ghRestGetFor<RestPullSnapshot>(token, path);
  }
  const cmp = await compareBaseToHead(token, owner, name, pull);
  const baseRepoFullName = pull.base.repo.full_name;
  const headRepoFullName = pull.head.repo?.full_name ?? baseRepoFullName;
  return {
    headSha: pull.head.sha,
    headRef: pull.head.ref,
    headRepoFullName,
    isFork: pull.head.repo == null || headRepoFullName !== baseRepoFullName,
    maintainerCanModify: pull.maintainer_can_modify,
    mergeable: pull.mergeable,
    mergeableState: pull.mergeable_state,
    baseRef: pull.base.ref,
    baseSha: cmp.baseSha ?? pull.base.sha,
    behindBy: cmp.behindBy,
    aheadBy: cmp.aheadBy,
  };
}

// One commit's parent SHAs (`GET /commits/{sha}`), in order — parent 0 is the first parent.
// Used to prove that a head move is the base-into-head merge WE asked for rather than a
// human push: only the former is a two-parent commit whose first parent is the old head.
export async function fetchCommitParents(
  token: string,
  owner: string,
  name: string,
  sha: string,
): Promise<string[]> {
  const commit = await ghRestGetFor<{ parents?: Array<{ sha: string }> }>(
    token,
    `/repos/${owner}/${name}/commits/${sha}`,
  );
  return (commit.parents ?? []).map((p) => p.sha);
}

// Is `sha` reachable from `ref`? `GET /compare/{ref}...{sha}` reports 'identical' or 'behind'
// exactly when it is. Returns null when the comparison can't be made (deleted ref, no access)
// — the caller must treat "don't know" as "no consent", never as a yes.
export async function isCommitContainedInRef(
  token: string,
  owner: string,
  name: string,
  ref: string,
  sha: string,
): Promise<boolean | null> {
  try {
    const cmp = await ghRestGetFor<{ status?: string }>(
      token,
      `/repos/${owner}/${name}/compare/${ref}...${sha}`,
    );
    return cmp.status === 'identical' || cmp.status === 'behind';
  } catch {
    return null;
  }
}

interface GqlPrCheckRollup {
  repository?: {
    pullRequest?: {
      commits?: {
        nodes?: Array<{
          commit?: {
            statusCheckRollup?: {
              state?: string | null;
              contexts?: {
                nodes?: Array<GqlCheckContext | null> | null;
                pageInfo?: { hasNextPage?: boolean | null } | null;
              } | null;
            } | null;
          };
        }>;
      } | null;
    } | null;
  } | null;
}

const PR_CHECK_ROLLUP_QUERY = /* GraphQL */ `
  query PrCheckRollup($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
                contexts(first: 100) {
                  pageInfo {
                    hasNextPage
                  }
                  nodes {
                    __typename
                    ... on CheckRun {
                      name
                      status
                      conclusion
                      detailsUrl
                    }
                    ... on StatusContext {
                      context
                      state
                      targetUrl
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * The LIVE rollup state of every check on a PR's head commit (SUCCESS / FAILURE / PENDING /
 * ERROR / EXPECTED), or null.
 *
 * GraphQL rather than REST because `statusCheckRollup` is the ONE field that spans both check
 * runs and legacy commit statuses; REST needs `/check-runs` and `/status` separately and still
 * makes the caller fold them. One point, one call.
 *
 * ⚠ NULL MEANS "WE DON'T KNOW", never "green". A deleted PR, a token that can't read checks
 * (`statusCheckRollup` is one of the sub-fields GitHub NULLS on a partial 200 — see
 * github/client.ts), or a commit no CI ever ran on all land here, so every caller must treat
 * null as "unproven" and take the conservative branch. Errors are swallowed for the same
 * reason: the auto-merge watcher reads this only to decide whether to let a LATER PR go first,
 * and a network blip must not turn into a reordering — or into a failure strike.
 */
export async function fetchPrHeadCheckRollup(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<string | null> {
  try {
    const gql = getGraphqlClientFor(token);
    const res = await gql<GqlPrCheckRollup>(PR_CHECK_ROLLUP_QUERY, { owner, name, number });
    const nodes = res.repository?.pullRequest?.commits?.nodes ?? [];
    const rollup = nodes[0]?.commit?.statusCheckRollup ?? null;
    if (!rollup) return null;
    // ⚠ LIMN'S OWN STATUS LINES ARE NOT CI (shared limn-status.ts): recomputed without them, so a
    // teammate's pending or unfinished review line never reads as running or failing checks.
    const contexts = rollup.contexts?.nodes
      ? rollup.contexts.nodes
          .filter((c): c is GqlCheckContext => c != null)
          .map((c) => ({ name: c.__typename === 'CheckRun' ? c.name : c.context, state: checkContextState(c) }))
      : null;
    return rollupStateWithoutLimn(rollup.state, contexts, rollup.contexts?.pageInfo?.hasNextPage !== true);
  } catch {
    return null;
  }
}

/** The head's CI jobs, Limn's own status lines left out (`isLimnStatusContext`). */
export interface PrHeadCheckCounts {
  headSha: string | null;
  total: number;
  running: number;
  failing: number;
  /** Every context fitted on the one page (≤ 100); false ⇒ the counts are a lower bound. */
  complete: boolean;
}

// The same query with the head's sha: the answer must be about the head the queue judged.
const PR_HEAD_CHECKS_QUERY = PR_CHECK_ROLLUP_QUERY.replace('statusCheckRollup {', 'oid statusCheckRollup {');

/**
 * THE AUTO FIX QUEUE's "have the CI jobs finished?" (coding/ai-fix/auto-fix-queue.ts): the same one-call
 * rollup read as `fetchPrHeadCheckRollup`, counted per context. The synced `ci_status` cannot say it: it
 * reads FAILURE as soon as ONE job fails, while others still run. null = unknown (never "finished").
 */
export async function fetchPrHeadCheckCounts(token: string, owner: string, name: string, number: number): Promise<PrHeadCheckCounts | null> {
  try {
    const gql = getGraphqlClientFor(token);
    const res = await gql<GqlPrCheckRollup & { repository?: { pullRequest?: { commits?: { nodes?: Array<{ commit?: { oid?: string | null } }> } } } }>(PR_HEAD_CHECKS_QUERY, { owner, name, number });
    const commit = res.repository?.pullRequest?.commits?.nodes?.[0]?.commit as ({ oid?: string | null; statusCheckRollup?: { state?: string | null; contexts?: { nodes?: Array<GqlCheckContext | null> | null; pageInfo?: { hasNextPage?: boolean | null } | null } | null } | null } | undefined);
    if (commit == null) return null;
    const rollup = commit.statusCheckRollup ?? null;
    const nodes = (rollup?.contexts?.nodes ?? []).filter((c): c is GqlCheckContext => c != null);
    const states = nodes
      .map((c) => ({ name: c.__typename === 'CheckRun' ? c.name : c.context, state: checkContextState(c) }))
      .filter((c) => !isLimnStatusContext(c.name));
    const complete = rollup?.contexts?.pageInfo?.hasNextPage !== true;
    const expected = (rollup?.state ?? '').toUpperCase() === 'EXPECTED';
    return {
      headSha: commit.oid ?? null,
      total: states.length,
      // A required check that has not reported yet (EXPECTED) is a job still to run.
      running: states.filter((c) => c.state === 'pending').length + (expected ? 1 : 0),
      failing: states.filter((c) => c.state === 'failure' || c.state === 'error').length,
      complete,
    };
  } catch {
    return null;
  }
}

// ---- PR merge + update-from-trunk (CORE / free tier) ----

// The repo's enabled merge methods + default branch (GET /repos/{o}/{n}). Not synced — a
// rarely-changing repo setting, fetched live only when the merge control opens. Missing flags
// default true (GitHub's own default for a new repo).
export async function fetchRepoMergeConfig(
  token: string,
  owner: string,
  name: string,
): Promise<{
  allowMergeCommit: boolean;
  allowSquashMerge: boolean;
  allowRebaseMerge: boolean;
  defaultBranch: string;
}> {
  const repo = await ghRestGetFor<{
    allow_merge_commit?: boolean;
    allow_squash_merge?: boolean;
    allow_rebase_merge?: boolean;
    default_branch: string;
  }>(token, `/repos/${owner}/${name}`);
  return {
    allowMergeCommit: repo.allow_merge_commit ?? true,
    allowSquashMerge: repo.allow_squash_merge ?? true,
    allowRebaseMerge: repo.allow_rebase_merge ?? true,
    defaultBranch: repo.default_branch,
  };
}

export type MergePrOutcome =
  | { ok: true; sha: string }
  | {
      ok: false;
      // head_moved (409 sha mismatch), method_disallowed (422), not_mergeable (405: protection /
      // failing checks / conflicts), error (anything else).
      reason: 'head_moved' | 'method_disallowed' | 'not_mergeable' | 'error';
      message: string;
    };

// Merge the PR via GitHub's native endpoint (PUT .../merge). Pins `sha` to the expected head so
// GitHub 409s if the branch moved. Cloud-safe, clone-free. The caller pre-checks conflicts.
export async function mergePullRequest(
  token: string,
  owner: string,
  name: string,
  number: number,
  opts: { method: MergeMethod; expectedHeadSha?: string },
  origin: WriteOrigin,
): Promise<MergePrOutcome> {
  return limnWrite(origin, 'merge', { prNumber: number }, () => mergePullRequestNow(token, owner, name, number, opts), (r) =>
    r.ok ? { detail: r.sha ? `merge commit ${r.sha}` : null } : { failed: r.message },
  );
}

async function mergePullRequestNow(
  token: string,
  owner: string,
  name: string,
  number: number,
  opts: { method: MergeMethod; expectedHeadSha?: string },
): Promise<MergePrOutcome> {
  const body: Record<string, unknown> = { merge_method: opts.method };
  if (opts.expectedHeadSha) body.sha = opts.expectedHeadSha;
  const res = await ghRestPutStatus(token, `/repos/${owner}/${name}/pulls/${number}/merge`, body);
  const j = (res.json ?? {}) as { merged?: boolean; sha?: string; message?: string };
  if (res.ok && j.merged) return { ok: true, sha: j.sha ?? '' };
  const message = j.message ?? res.text.slice(0, 300);
  const reason =
    res.status === 409
      ? 'head_moved'
      : res.status === 422
        ? 'method_disallowed'
        : res.status === 405
          ? 'not_mergeable'
          : 'error';
  return { ok: false, reason, message };
}

export type ClosePrOutcome =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'error'; message: string };

// Close an open PR (REST PATCH `{ state: 'closed' }`) — WITHOUT merging. Reversible on
// GitHub (it can be reopened), so no head-SHA pin is needed. Permission is re-checked by the
// caller (author OR write+). A 404 usually means the token can't see the PR (private/SSO).
export async function closePullRequest(
  token: string,
  owner: string,
  name: string,
  number: number,
  origin: WriteOrigin,
): Promise<ClosePrOutcome> {
  return limnWrite(
    origin,
    'close',
    { prNumber: number },
    async (): Promise<ClosePrOutcome> => {
      const res = await ghRestPatchStatus(token, `/repos/${owner}/${name}/pulls/${number}`, {
        state: 'closed',
      });
      if (res.ok) return { ok: true };
      const j = (res.json ?? {}) as { message?: string };
      const message = j.message ?? res.text.slice(0, 300);
      return { ok: false, reason: res.status === 404 ? 'not_found' : 'error', message };
    },
    (r) => (r.ok ? {} : { failed: r.message }),
  );
}

export type ReopenPrOutcome =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'not_reopenable' | 'error'; message: string };

// Reopen a closed, unmerged PR (REST PATCH `{ state: 'open' }`) — the exact inverse of
// closePullRequest, same endpoint, same permission rule (author OR write+), re-checked by the
// caller. No head-SHA pin: reopening asserts nothing about the code.
//
// ⚠ 422 IS A REAL, EXPECTED ANSWER AND ITS USEFUL TEXT IS NESTED. GitHub refuses to reopen a PR
// whose HEAD BRANCH has been deleted (the ordinary aftermath of a close), and refuses on an
// archived repo. The top-level `message` on those is "Validation Failed" — useless on screen —
// while `errors[0].message` is the actual sentence ("state cannot be changed. …"). Prefer the
// nested one so the UI can state the fact instead of narrating a shrug. Reported as
// `not_reopenable` so the route can answer 409 rather than 502: nothing is broken, the reopen is
// simply not available.
export async function reopenPullRequest(
  token: string,
  owner: string,
  name: string,
  number: number,
  origin: WriteOrigin,
): Promise<ReopenPrOutcome> {
  return limnWrite(origin, 'reopen', { prNumber: number }, () => reopenPullRequestNow(token, owner, name, number), (r) =>
    r.ok ? {} : { failed: r.message },
  );
}

async function reopenPullRequestNow(token: string, owner: string, name: string, number: number): Promise<ReopenPrOutcome> {
  const res = await ghRestPatchStatus(token, `/repos/${owner}/${name}/pulls/${number}`, {
    state: 'open',
  });
  if (res.ok) return { ok: true };
  const j = (res.json ?? {}) as { message?: string; errors?: { message?: string }[] };
  const message = j.errors?.find((e) => e.message)?.message ?? j.message ?? res.text.slice(0, 300);
  const reason =
    res.status === 404
      ? 'not_found'
      : res.status === 422 || res.status === 403
        ? 'not_reopenable'
        : 'error';
  return { ok: false, reason, message };
}

export type UpdateBranchOutcome =
  | { ok: true }
  | { ok: false; reason: 'head_moved' | 'conflicts' | 'error'; message: string };

// GitHub's NATIVE "update branch from base" (PUT .../update-branch) — a merge commit of the base
// into the head. Cloud-safe, clone-free (the cloud path for update-from-trunk). Merge-only: there
// is no native rebase. 202 = accepted; 422 = can't update — which GitHub uses BOTH for a stale
// expected_head_sha (a head-moved race — its message mentions the expected head sha) AND for a
// genuine can't-merge, so we disambiguate on the message.
export async function updatePullRequestBranch(
  token: string,
  owner: string,
  name: string,
  number: number,
  expectedHeadSha: string | undefined,
  origin: WriteOrigin,
): Promise<UpdateBranchOutcome> {
  return limnWrite(
    origin,
    'branch_update',
    { prNumber: number },
    () => updatePullRequestBranchNow(token, owner, name, number, expectedHeadSha),
    (r) => (r.ok ? { detail: expectedHeadSha ? `from ${expectedHeadSha}` : null } : { failed: r.message }),
  );
}

async function updatePullRequestBranchNow(
  token: string,
  owner: string,
  name: string,
  number: number,
  expectedHeadSha: string | undefined,
): Promise<UpdateBranchOutcome> {
  const body = expectedHeadSha ? { expected_head_sha: expectedHeadSha } : undefined;
  const res = await ghRestPutStatus(
    token,
    `/repos/${owner}/${name}/pulls/${number}/update-branch`,
    body,
  );
  if (res.status === 202) return { ok: true };
  const j = (res.json ?? {}) as { message?: string };
  const message = j.message ?? res.text.slice(0, 300);
  const headMoved = res.status === 409 || /expected head sha/i.test(message);
  const reason = headMoved ? 'head_moved' : res.status === 422 ? 'conflicts' : 'error';
  return { ok: false, reason, message };
}

// The PR's unified diff via the REST API (Accept: application/vnd.github.diff) —
// cloud-ready, per-account. GitHub caps this media type at 20,000 lines and returns 406
// past it (a large PR — e.g. bulk data/generated files). In that case we fall back to the
// per-file endpoint, which has no total-lines cap, and synthesise a unified diff from each
// file's `patch`. Without this fallback the diff came back empty and the AI summary / CI
// analysis / fixer would (correctly, but uselessly) report "the diff is empty".
export async function fetchPrUnifiedDiff(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<string> {
  const path = `/repos/${owner}/${name}/pulls/${number}`;
  const res = await ghRestGetDiffStatus(token, path);
  if (res.ok) return res.text;
  if (res.status === 406) {
    return reconstructUnifiedDiffFromFiles(token, owner, name, number);
  }
  throw new Error(
    `GitHub REST GET(diff) ${path} -> ${res.status}: ${res.text.slice(0, 300)}`,
  );
}

// Synthesise a unified diff from GitHub's per-file `patch`es — the fallback when the
// whole-PR .diff 406s (too large). The /files endpoint has no total-lines cap (up to 3000
// files); a file's `patch` is omitted when it's binary or a single file's own diff is too
// large, so we name those with their churn/status. The synthetic `diff --git a/… b/…`
// headers keep the result splittable by capDiff's per-file budgeter (so a summary still
// stays within the prompt's char budget, grounded in the files that DO have patches).
export function filesToUnifiedDiff(
  files: Array<{
    filename: string;
    previous_filename?: string;
    status: string;
    additions: number;
    deletions: number;
    patch?: string;
  }>,
): string {
  const parts: string[] = [];
  for (const f of files) {
    const aPath = f.previous_filename ?? f.filename;
    parts.push(`diff --git a/${aPath} b/${f.filename}`);
    if (f.patch) {
      parts.push(`--- a/${aPath}`, `+++ b/${f.filename}`, f.patch);
    } else {
      // GitHub omits `patch` for binary files, a single file whose own diff is too large,
      // and some no-content changes (pure rename / mode-only). Lead with the authoritative
      // status + churn (the real signal) and hedge the reason so a rename isn't mislabelled.
      parts.push(
        `(diff not shown — status=${f.status}, +${f.additions}/-${f.deletions}; likely binary or too large)`,
      );
    }
  }
  return parts.join('\n');
}

async function reconstructUnifiedDiffFromFiles(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<string> {
  // 300 files is plenty for a grounded summary and bounds the paging to ~3 requests; the
  // downstream capDiff trims further to the prompt's char budget.
  const { files } = await fetchPrFilesWithPatch(token, owner, name, number, 300);
  return filesToUnifiedDiff(files);
}

interface RestCreatedPull {
  number: number;
  html_url: string;
  node_id?: string | null;
}

// Open a pull request (per-account). `head` is the branch to merge FROM (in the base
// repo — the fixer only ever creates branches in the base repo, so no `owner:branch`
// cross-fork form is needed); `base` the branch to merge INTO.
export async function createPullRequest(
  token: string,
  args: {
    owner: string;
    name: string;
    head: string;
    base: string;
    title: string;
    body: string;
    /** Open it as a DRAFT (a story build's default). Absent ⇒ the field is not sent (ready for review). */
    draft?: boolean;
  },
  origin: WriteOrigin,
): Promise<{ number: number; url: string; nodeId: string | null }> {
  return limnWrite(
    origin,
    'open_pr',
    {},
    async () => {
      const res = await ghRestPostFor<RestCreatedPull>(
        token,
        `/repos/${args.owner}/${args.name}/pulls`,
        {
          title: args.title,
          head: args.head,
          base: args.base,
          body: args.body,
          ...(args.draft === true ? { draft: true } : {}),
        },
      );
      return { number: res.number, url: res.html_url, nodeId: res.node_id ?? null };
    },
    (r) => ({ prNumber: r.number, githubNodeId: r.nodeId }),
  );
}

// ---- Request reviewers on a PR (REST) ----

// Request one or more reviewers on a PR (POST .../pulls/:n/requested_reviewers with
// { reviewers: [login…], team_reviewers: [slug…] }). Needs a token with write/triage
// access; GitHub 422s if a login isn't a collaborator or is the PR author (the caller
// filters the author out). `teamSlugs` requests a whole team (a CODEOWNERS `@org/team`)
// WITHOUT expanding its membership — GitHub resolves the slug against the repo's org.
// Returns 201 with the updated PR body, which we don't need — the refreshed request
// state arrives on the next sync (reviewRequests are re-derived each sync).
export async function requestReviewers(
  token: string,
  owner: string,
  name: string,
  number: number,
  logins: string[],
  teamSlugs: string[],
  origin: WriteOrigin,
): Promise<void> {
  const body: { reviewers: string[]; team_reviewers?: string[] } = { reviewers: logins };
  if (teamSlugs.length > 0) body.team_reviewers = teamSlugs;
  await limnWrite(
    origin,
    'request_reviewers',
    { prNumber: number },
    () => ghRestPostFor<unknown>(token, `/repos/${owner}/${name}/pulls/${number}/requested_reviewers`, body),
    () => ({ detail: [...logins, ...teamSlugs.map((t) => `@${t}`)].join(', ') }),
  );
}

// ---- Re-trigger a GitHub Actions workflow run ----

// Re-run a workflow run (per-account). `mode: 'failed'` reruns only the failed jobs
// (POST .../runs/:runId/rerun-failed-jobs); `mode: 'all'` reruns the whole run
// (POST .../runs/:runId/rerun). GitHub returns 201 with an EMPTY body and queues the
// run asynchronously; the caller has no run id to poll (the refreshed status arrives
// on the next sync). Uses the no-content POST helper so the empty success body isn't
// JSON-parsed. Needs a token with actions:write — fails loud (throws) otherwise,
// matching the other write helpers.
export async function rerunWorkflowRun(
  token: string,
  owner: string,
  name: string,
  runId: number,
  mode: 'failed' | 'all',
  origin: WriteOrigin,
): Promise<void> {
  const suffix = mode === 'failed' ? 'rerun-failed-jobs' : 'rerun';
  await limnWrite(
    origin,
    'rerun',
    {},
    () => ghRestPostNoContent(token, `/repos/${owner}/${name}/actions/runs/${runId}/${suffix}`),
    () => ({ githubDatabaseId: runId }),
  );
}

// ---- GitHub's native merge QUEUE (GraphQL only) -----------------------------------------
//
// House style in this file is REST-first. The merge queue forks to GraphQL because it has to:
// `enqueuePullRequest` / `dequeuePullRequest` are GA GraphQL mutations with NO REST
// equivalent, and queue presence is not inferable from anything REST returns — in particular
// `MergeStateStatus` has no QUEUED value, so a queued PR looks like any other (queued PRs here
// have read 'clean' and 'unknown').
//
// MEMBERSHIP AND ENTRY STATE ARE SYNCED (`pull_requests.in_merge_queue` +
// `merge_queue_entry_state`): the sync walk writes them, and every caller of the three functions
// below that holds a positive answer stamps them through `db/pr-merge-queue-stamp.ts`. POSITION
// and ETA are not: they change minute to minute and only the merge control renders them, so they
// are fetched live in GET /api/prs/:id/merge-options and never stored.

// `MergeQueueEntry.estimatedTimeToMerge` is an Int of SECONDS in the GitHub schema; the wire
// type (PrMergeQueueInfo.estimatedTimeToMergeMs) is milliseconds, so it is scaled here — the
// one place that assumption lives.
const SECONDS_TO_MS = 1000;

interface GqlMergeQueueState {
  repository: {
    pullRequest: {
      state: string;
      reviewDecision: string | null;
      isMergeQueueEnabled: boolean;
      isInMergeQueue: boolean;
      mergeQueueEntry: {
        position: number | null;
        state: string | null;
        estimatedTimeToMerge: number | null;
        enqueuedAt: string | null;
      } | null;
    } | null;
  } | null;
}

const MERGE_QUEUE_STATE_QUERY = /* GraphQL */ `
  query MergeQueueState($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        state
        reviewDecision
        isMergeQueueEnabled
        isInMergeQueue
        mergeQueueEntry {
          position
          state
          estimatedTimeToMerge
          enqueuedAt
        }
      }
    }
  }
`;

export interface MergeQueueState {
  // The PR's BASE ref has a merge queue configured (the repo-level capability).
  enabled: boolean;
  inQueue: boolean;
  position: number | null;
  // GitHub's MergeQueueEntryState: AWAITING_CHECKS | LOCKED | MERGEABLE | QUEUED | UNMERGEABLE.
  state: string | null;
  estimatedTimeToMergeMs: number | null;
  enqueuedAt: string | null;
  // The PR's LIVE state (OPEN | CLOSED | MERGED) from the same query — the auto-merge watcher
  // reads it because a fast queue can merge within a tick, before the sync observes it.
  prState: string;
  // GitHub's PullRequestReviewDecision (APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED), null
  // when the base requires no reviews. The review half of branch protection BLOCKS an enqueue by
  // name, so the watcher waits on it instead of hammering the mutation. (Checks can block entry
  // too, on a branch that requires them BEFORE the queue — see `isWaitableEnqueueRefusal`.)
  reviewDecision: string | null;
}

// Live merge-queue state for one PR. Returns null when the PR can't be read (deleted, or the
// token can't see it) — the caller renders "no merge queue" rather than failing the whole
// merge-options fetch.
export async function fetchMergeQueueState(
  token: string,
  owner: string,
  name: string,
  number: number,
): Promise<MergeQueueState | null> {
  const gql = getGraphqlClientFor(token);
  const res = await gql<GqlMergeQueueState>(MERGE_QUEUE_STATE_QUERY, {
    owner,
    name,
    number,
  });
  const pr = res.repository?.pullRequest;
  if (!pr) return null;
  const entry = pr.mergeQueueEntry;
  return {
    enabled: pr.isMergeQueueEnabled,
    inQueue: pr.isInMergeQueue,
    position: entry?.position ?? null,
    state: entry?.state ?? null,
    estimatedTimeToMergeMs:
      entry?.estimatedTimeToMerge != null ? entry.estimatedTimeToMerge * SECONDS_TO_MS : null,
    enqueuedAt: entry?.enqueuedAt ?? null,
    prState: pr.state,
    reviewDecision: pr.reviewDecision,
  };
}

interface GqlEnqueueResponse {
  // `mergeQueueEntry` is schema-NULLABLE — GitHub can return a 200 with a null payload on a
  // partial success, exactly like addPullRequestReviewThreadReply above.
  enqueuePullRequest: {
    mergeQueueEntry: {
      position: number | null;
      state: string | null;
      estimatedTimeToMerge: number | null;
    } | null;
  } | null;
}

const ENQUEUE_MUTATION = /* GraphQL */ `
  mutation EnqueuePr($input: EnqueuePullRequestInput!) {
    enqueuePullRequest(input: $input) {
      mergeQueueEntry {
        position
        state
        estimatedTimeToMerge
      }
    }
  }
`;

const DEQUEUE_MUTATION = /* GraphQL */ `
  mutation DequeuePr($input: DequeuePullRequestInput!) {
    dequeuePullRequest(input: $input) {
      mergeQueueEntry {
        position
      }
    }
  }
`;

interface GqlDequeueResponse {
  dequeuePullRequest: { mergeQueueEntry: { position: number | null } | null } | null;
}

/**
 * Add the PR to its base branch's merge queue. `expectedHeadOid` pins the enqueue to the head
 * the caller saw — GitHub rejects the mutation if the branch moved, the same consent anchor
 * the direct merge uses (`sha` on PUT .../merge).
 *
 * `prNodeId` is the PR's GraphQL node id (pullRequests.githubNodeId), NOT its number.
 */
/**
 * Is this enqueue refusal GitHub saying "not yet" rather than "no"?
 *
 * ⚠ THIS EXISTS BECAUSE THE OPPOSITE ASSUMPTION KILLED REAL INTENTS. `enqueueWhenReady`'s
 * comment asserted that checks do not gate entry ("AWAITING_CHECKS is a normal entry state; the
 * queue runs them itself"), which is true of a queue configured to run its own checks and FALSE
 * of a branch whose protection requires them before entry. On the reporting account 3 of 21
 * armed intents died this way, and two of them were refused purely because CI had not finished:
 *
 *   "Pull request 2 of 3 required status checks are in progress."
 *   "2 of 2 required status checks have not succeeded: 1 expected."
 *
 * A refusal like that is the exact condition arming exists to wait out. Treated as an error it
 * burned a strike, and three strikes at a two-minute tick killed the intent about six minutes
 * after the user armed it — with CI still running.
 *
 * ⚠ MATCHES THE CONDITION, NOT THE WORD "check". A refusal naming a rule the watcher can never
 * satisfy on its own (a missing review, a draft, a protected-branch restriction) must still fail
 * — waiting forever on those is its own bug. Failing statuses are deliberately INCLUDED as
 * waitable: a red check is routinely re-run or fixed by a push, and a push disarms us anyway
 * through the head pin, which is the honest exit.
 */
export function isWaitableEnqueueRefusal(message: string): boolean {
  const m = message.toLowerCase();
  if (!m.includes('status check') && !m.includes('required statuses')) return false;
  return (
    m.includes('in progress') ||
    m.includes('have not succeeded') ||
    m.includes('has not succeeded') ||
    m.includes('expected') ||
    m.includes('pending') ||
    m.includes('queued') ||
    m.includes('failing')
  );
}

/**
 * Is this (waitable) enqueue refusal GitHub saying the checks FAILED, rather than "still running"?
 *
 * ⚠ THE SPLIT THE BACK-OFF NEEDS. Both are "not yet" (`isWaitableEnqueueRefusal`), but they ask for
 * different waits: a running check finishes on its own, so re-asking once GitHub stops saying
 * `blocked` is right; a FAILED one does not, and re-asking every restart for days is the loop this
 * exists to end. A failing refusal BACKS OFF the intent (phase `checks_failed`) until the synced CI
 * on that head is green again. "have not succeeded" is deliberately NOT here — GitHub uses it for
 * an `expected` (not yet reported) check too.
 */
export function isFailingEnqueueRefusal(message: string): boolean {
  if (!isWaitableEnqueueRefusal(message)) return false;
  const m = message.toLowerCase();
  // ⚠ NOT the bare word "failed": GitHub's own envelope ("Request failed due to following
  // response errors") wraps every refusal, the in-progress ones included.
  return m.includes('failing') || m.includes('failure');
}

export async function enqueuePullRequestOnQueue(
  token: string,
  prNodeId: string,
  expectedHeadOid: string | undefined,
  origin: WriteOrigin,
): Promise<{ position: number | null; state: string | null; estimatedTimeToMergeMs: number | null }> {
  return limnWrite(
    origin,
    'enqueue',
    {},
    async () => {
      const gql = getGraphqlClientFor(token);
      const input: Record<string, unknown> = { pullRequestId: prNodeId };
      if (expectedHeadOid) input.expectedHeadOid = expectedHeadOid;
      const res = await gql<GqlEnqueueResponse>(ENQUEUE_MUTATION, { input });
      const entry = res.enqueuePullRequest?.mergeQueueEntry ?? null;
      return {
        position: entry?.position ?? null,
        state: entry?.state ?? null,
        estimatedTimeToMergeMs:
          entry?.estimatedTimeToMerge != null ? entry.estimatedTimeToMerge * SECONDS_TO_MS : null,
      };
    },
    () => ({ githubNodeId: prNodeId }),
  );
}

/** Remove the PR from the merge queue. `DequeuePullRequestInput.id` is the PR's node id. */
export async function dequeuePullRequestFromQueue(
  token: string,
  prNodeId: string,
  origin: WriteOrigin,
): Promise<void> {
  await limnWrite(
    origin,
    'dequeue',
    {},
    async () => {
      const gql = getGraphqlClientFor(token);
      await gql<GqlDequeueResponse>(DEQUEUE_MUTATION, { input: { id: prNodeId } });
    },
    () => ({ githubNodeId: prNodeId }),
  );
}

// ---- Emoji reactions (GraphQL) ----
//
// GraphQL for all three target kinds, not REST, and not by choice: GitHub's REST reactions API
// has endpoints for issue comments and PR review comments but NONE for a pull request REVIEW,
// and a review body is the highest-value reaction target in this product (it is where a bot's
// summary verdict lands). One code path beats two.
//
// `removeReaction` needs only (subjectId, content) — unlike REST, which requires a reaction id
// you must first list — so add and remove are genuinely symmetric.
//
// The payload's `subject` carries the FRESH post-write state, which is what lets the route
// return authoritative truth in one round trip instead of promising "on the next sync".
// Nothing about reactions is stored locally, so there is no row to stamp.

interface GqlReactionMutationResponse {
  // Both payloads are schema-NULLABLE on `subject`; guard before dereferencing.
  subject: {
    id: string;
    viewerCanReact?: boolean | null;
    reactionGroups?: GqlReactionGroup[] | null;
  } | null;
}

// ⚠ `reactors` takes NO `first:` — see github/queries.ts for the measured 44× cost cliff.
const REACTION_SUBJECT_FIELDS = /* GraphQL */ `
  subject {
    id
    ... on Reactable {
      viewerCanReact
      reactionGroups {
        content
        viewerHasReacted
        reactors {
          totalCount
        }
      }
    }
  }
`;

const ADD_REACTION_MUTATION = /* GraphQL */ `
  mutation AddReaction($input: AddReactionInput!) {
    addReaction(input: $input) {
      ${REACTION_SUBJECT_FIELDS}
    }
  }
`;

const REMOVE_REACTION_MUTATION = /* GraphQL */ `
  mutation RemoveReaction($input: RemoveReactionInput!) {
    removeReaction(input: $input) {
      ${REACTION_SUBJECT_FIELDS}
    }
  }
`;

/**
 * Toggle one reaction on one subject. `subjectNodeId` is the comment / review body's GitHub
 * node id; `content` is the lowercase wire value, mapped to GitHub's enum here.
 *
 * Returns the subject's post-write group set. Adding a reaction the viewer already has (or
 * removing one they never had) is idempotent on GitHub's side, so a double-click cannot
 * desynchronise the count.
 *
 * ⚠ ASYMMETRY WITH THE READ PATH, and it is GitHub's, not ours. `fetchReactionsForNodes`
 * feeds `noteBudget` from the `rateLimit` block it selects; this cannot, because `rateLimit`
 * is a field on the `Query` root ONLY — GitHub's `Mutation` type does not expose it
 * (verified by introspection), so there is no block to select here. Reading it back would
 * mean plumbing the HTTP response headers out of the graphql client, which is not worth one
 * budget observation per user click. The PROTECTIVE half is covered regardless: the caller
 * classifies a failure through `isRateLimitError` and calls `noteLimited`, so a toggle that
 * discovers the limit still teaches the shared budget and the next lookup skips itself.
 */
export async function setReaction(
  token: string,
  subjectNodeId: string,
  content: ReactionContent,
  add: boolean,
  origin: WriteOrigin,
): Promise<{ groups: ReactionGroupSummary[]; viewerCanReact: boolean }> {
  return limnWrite(origin, 'reaction', {}, () => setReactionNow(token, subjectNodeId, content, add), () => ({
    githubNodeId: subjectNodeId,
    detail: `${add ? '+' : '-'}${content}`,
  }));
}

async function setReactionNow(
  token: string,
  subjectNodeId: string,
  content: ReactionContent,
  add: boolean,
): Promise<{ groups: ReactionGroupSummary[]; viewerCanReact: boolean }> {
  const gql = getGraphqlClientFor(token);
  const input = { subjectId: subjectNodeId, content: toGithubReactionContent(content) };
  const res = await gql<
    { addReaction: GqlReactionMutationResponse } & { removeReaction: GqlReactionMutationResponse }
  >(add ? ADD_REACTION_MUTATION : REMOVE_REACTION_MUTATION, { input });
  const payload = add ? res.addReaction : res.removeReaction;
  const subject = payload?.subject ?? null;
  if (!subject) {
    throw new Error(
      `GitHub returned no subject for the reaction ${add ? 'add' : 'remove'} (it may still have applied)`,
    );
  }
  return {
    groups: summariseReactionGroups(subject.reactionGroups),
    viewerCanReact: subject.viewerCanReact === true,
  };
}

// ---- Release tags and pre-releases (docs/RELEASES.md § Releases tab 6) ----
//
// The READER's Confirm (releases/create.ts) — the caller claims each write first and never retries.
// `createAnnotatedReleaseTag` makes the annotated tag object on the commit, then its ref; it NEVER moves
// a ref (no PATCH): a 422 on the ref (the name exists) is reported as `exists`. Errors carry GitHub's
// `status` (ghRest), which the caller turns into a short sentence.

export async function createAnnotatedReleaseTag(
  token: string,
  args: { owner: string; name: string; tag: string; sha: string; message: string },
  origin: WriteOrigin,
): Promise<{ tagObjectOid: string }> {
  return limnWrite(
    origin,
    'release_tag',
    {},
    async () => {
      const seg = encodeURIComponent;
      const obj = await ghRestPostFor<{ sha?: string }>(token, `/repos/${seg(args.owner)}/${seg(args.name)}/git/tags`, {
        tag: args.tag,
        message: args.message,
        object: args.sha,
        type: 'commit',
      });
      if (typeof obj.sha !== 'string') throw Object.assign(new Error('GitHub returned no tag object'), { status: 422, stage: 'object' });
      try {
        await ghRestPostFor<unknown>(token, `/repos/${seg(args.owner)}/${seg(args.name)}/git/refs`, { ref: `refs/tags/${args.tag}`, sha: obj.sha });
      } catch (err) {
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), { stage: 'ref' });
      }
      return { tagObjectOid: obj.sha };
    },
    () => ({ detail: args.tag }),
  );
}

// HOTFIX (docs/STORY-BUILD.md § Hotfix builds): `hotfix/<tag>` made at the release commit, on the reader's Push.
// A NEW ref only (POST git/refs): it never moves one. GitHub's 422 ("Reference already exists") comes back as
// `exists`, so the caller re-reads the branch instead of guessing.
export async function createHotfixBranch(
  token: string,
  args: { owner: string; name: string; branch: string; sha: string },
  origin: WriteOrigin,
): Promise<{ outcome: 'created' } | { outcome: 'exists' }> {
  return limnWrite(
    origin,
    'hotfix_branch',
    {},
    async (): Promise<{ outcome: 'created' } | { outcome: 'exists' }> => {
      const seg = encodeURIComponent;
      try {
        await ghRestPostFor<unknown>(token, `/repos/${seg(args.owner)}/${seg(args.name)}/git/refs`, { ref: `refs/heads/${args.branch}`, sha: args.sha });
        return { outcome: 'created' };
      } catch (err) {
        if ((err as { status?: number })?.status === 422) return { outcome: 'exists' };
        throw err;
      }
    },
    () => ({ detail: args.branch }),
  );
}

/** The OPEN pull requests whose base is `branch` (a hotfix branch that moved past its release: the tab names
 *  them). A read; at most 30, newest first. Throws on a failed read. */
export async function fetchOpenPrsOnBase(
  token: string,
  owner: string,
  name: string,
  branch: string,
): Promise<Array<{ number: number; title: string; url: string | null }>> {
  const seg = encodeURIComponent;
  const rows = await ghRestGetFor<Array<{ number?: unknown; title?: unknown; html_url?: unknown }>>(
    token,
    `/repos/${seg(owner)}/${seg(name)}/pulls?state=open&base=${seg(branch)}&sort=created&direction=desc&per_page=30`,
  );
  return (Array.isArray(rows) ? rows : [])
    .filter((p): p is { number: number; title?: unknown; html_url?: unknown } => typeof p.number === 'number')
    .map((p) => ({ number: p.number, title: typeof p.title === 'string' ? p.title : '', url: typeof p.html_url === 'string' ? p.html_url : null }));
}

export async function createGithubPrerelease(
  token: string,
  args: { owner: string; name: string; tag: string; title: string; body: string },
  origin: WriteOrigin,
): Promise<{ id: number; url: string }> {
  return limnWrite(
    origin,
    'prerelease',
    {},
    async () => {
      const seg = encodeURIComponent;
      const r = await ghRestPostFor<{ id?: number; html_url?: string }>(token, `/repos/${seg(args.owner)}/${seg(args.name)}/releases`, {
        tag_name: args.tag,
        name: args.title,
        body: args.body,
        prerelease: true,
        draft: false,
      });
      if (typeof r.id !== 'number' || typeof r.html_url !== 'string') throw Object.assign(new Error('GitHub returned no release'), { status: 422 });
      return { id: r.id, url: r.html_url };
    },
    (r) => ({ detail: r.url }),
  );
}

// ---- Git data writes (the Implement build claim's placeholder branch) ----
// Raw git-data REST writes live here, with the other guarded writes (write-origin.test.ts). The
// placeholder belongs to the reader's Implement build, so its caller passes the reader's origin.

/** POST git/commits: a commit object on `tree` with the given parents. Returns its sha. */
export async function createGitCommit(
  token: string,
  owner: string,
  name: string,
  commit: { message: string; treeOid: string; parentOids: string[] },
  origin: WriteOrigin,
): Promise<string> {
  return limnWrite(
    origin,
    'push',
    {},
    async () => {
      const made = await ghRestPostFor<{ sha: string }>(token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/commits`, {
        message: commit.message,
        tree: commit.treeOid,
        parents: commit.parentOids,
      });
      return made.sha;
    },
    (sha) => ({ commitSha: sha }),
  );
}

/** POST git/refs: create `refs/heads/<branch>` at `sha`. GitHub answers 422 when the ref exists (thrown with `status`). */
export async function createGitBranchRef(
  token: string,
  owner: string,
  name: string,
  branch: string,
  sha: string,
  origin: WriteOrigin,
): Promise<void> {
  return limnWrite(
    origin,
    'push',
    {},
    async () => {
      await ghRestPostFor(token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/refs`, { ref: `refs/heads/${branch}`, sha });
    },
    () => ({ commitSha: sha }),
  );
}

const branchRefPath = (branch: string): string => branch.split('/').map(encodeURIComponent).join('/');

/**
 * PUT contents: create or replace ONE file on `branch` as one commit (the team config's "Raise a pull request",
 * on the reader's press). `sha` is the blob being replaced (GitHub refuses an update without it). Throws with
 * the HTTP `status` on a non-2xx. Returns the new commit's sha.
 */
export async function putRepoFile(
  token: string,
  args: { owner: string; name: string; path: string; branch: string; message: string; text: string; sha?: string },
  origin: WriteOrigin,
): Promise<string> {
  return limnWrite(
    origin,
    'push',
    {},
    async () => {
      const filePath = args.path.split('/').map(encodeURIComponent).join('/');
      const res = await ghRestPutStatus(token, `/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(args.name)}/contents/${filePath}`, {
        message: args.message,
        content: Buffer.from(args.text, 'utf8').toString('base64'),
        branch: args.branch,
        ...(args.sha != null ? { sha: args.sha } : {}),
      });
      const commit = (res.json as { commit?: { sha?: unknown } } | null)?.commit?.sha;
      if (!res.ok || typeof commit !== 'string') {
        throw Object.assign(new Error(`GitHub REST PUT contents -> ${res.status}: ${res.text.slice(0, 300)}`), { status: res.status });
      }
      return commit;
    },
    (sha) => ({ commitSha: sha }),
  );
}

/** PATCH git/refs/heads/<branch> to `sha` with `force: false` (a fast-forward only). Returns the HTTP outcome. */
export async function fastForwardGitBranchRef(
  token: string,
  owner: string,
  name: string,
  branch: string,
  sha: string,
  origin: WriteOrigin,
): Promise<{ ok: boolean; status: number }> {
  return limnWrite(
    origin,
    'push',
    {},
    async () => {
      const res = await ghRestPatchStatus(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/refs/heads/${branchRefPath(branch)}`,
        { sha, force: false },
      );
      return { ok: res.ok, status: res.status };
    },
    (r) => (r.ok ? { commitSha: sha } : { failed: `HTTP ${r.status}` }),
  );
}

/** DELETE git/refs/heads/<branch>. true when GitHub deleted it. */
export async function deleteGitBranchRef(
  token: string,
  owner: string,
  name: string,
  branch: string,
  origin: WriteOrigin,
): Promise<boolean> {
  return limnWrite(
    origin,
    'push',
    {},
    async () => {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/refs/heads/${branchRefPath(branch)}`,
        {
          method: 'DELETE',
          headers: { authorization: `token ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
        },
      );
      return res.ok;
    },
    (ok) => (ok ? { detail: `deleted ${branch}` } : { failed: `delete ${branch} refused` }),
  );
}
