// THE HOST'S GITHUB READS FOR PEER LOOKUPS (docs/CLAUDE-REVIEW.md § Peers → Reading other PRs).
//
// A review may need another repository's pull request: the frontend PR that goes with a backend PR, the
// PR a reply links to. These reads run IN THE HOST, with the reader's own token (`getAccessToken`, the
// ONE door); the agent never holds a token and never reaches GitHub itself (its Bash stays denied).
//
// ⚠ GITHUB RATE LIMITS ARE PRE-EMPTED, never surfaced as errors (CLAUDE.md § Sync pipeline): every read
//   first asks the account's budget (`isLimited` / `isBudgetLow`) and answers `rate_limited` without a
//   request when it is low; a 403/429 from the limiter is noted (`noteLimited`) and answered the same.
// ⚠ EVERYTHING READ HERE IS UNTRUSTED: titles, bodies, file contents and patches were written by other
//   people. Callers fence it (peer-tools/session.ts) and cap it.
// The seam (`PeerGithub`) keeps tests off the network: they pass a fake.
import { getAccessToken } from '../../auth/account.js';
import { ghRestGetFor, isRateLimitError } from '../../github/client.js';
import { fetchFileAtRef, fetchPrFilesPage, type FileAtRef } from '../../github/pr-file-content.js';
import { isBudgetLow, isLimited, noteLimited } from '../../github/rate-budget.js';

/** A read that could not be made: the budget is low (pre-empted), the thing is not there, or GitHub failed. */
export class PeerReadUnavailable extends Error {
  constructor(
    readonly reason: 'rate_limited' | 'not_found' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

export interface PeerPrMeta {
  owner: string;
  name: string;
  number: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  headRef: string | null;
  headSha: string | null;
  baseRef: string | null;
  author: string | null;
  /** The description, as GitHub has it (untrusted; callers clip it). */
  body: string;
}

export interface PeerPrFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  /** GitHub's unified patch for the file, when it gave one (absent for a binary or a huge file). */
  patch?: string;
}

export interface PeerPrRef {
  owner: string;
  name: string;
  number: number;
  title: string;
  state: 'open' | 'closed';
}

/** The reads a lookup or the discovery may make. Every method may throw `PeerReadUnavailable`. */
export interface PeerGithub {
  pr(owner: string, name: string, number: number): Promise<PeerPrMeta>;
  /** The first `maxFiles` changed files (one page of 100 at a time). */
  prFiles(owner: string, name: string, number: number, maxFiles: number): Promise<PeerPrFile[]>;
  file(owner: string, name: string, ref: string, path: string): Promise<FileAtRef>;
  /** PRs matching an issue-search query (`is:pr` is added). At most `limit`. */
  searchPrs(query: string, limit: number): Promise<PeerPrRef[]>;
  /** The PRs GitHub lists as cross-referencing or connected to this one (its timeline). */
  timelinePrRefs(owner: string, name: string, number: number): Promise<Array<{ owner: string; name: string; number: number }>>;
  /** The first conversation comments' bodies on this PR (untrusted), at most `limit`. */
  commentBodies(owner: string, name: string, number: number, limit: number): Promise<string[]>;
}

const seg = (s: string): string => encodeURIComponent(s);

interface RestPull {
  number: number;
  title: string | null;
  state: string;
  merged_at?: string | null;
  merged?: boolean;
  body?: string | null;
  user?: { login?: string } | null;
  head?: { ref?: string; sha?: string } | null;
  base?: { ref?: string } | null;
}

interface RestSearch {
  items?: Array<{ number: number; title?: string | null; state?: string; repository_url?: string; pull_request?: unknown }>;
}

interface RestTimelineEvent {
  event?: string;
  source?: { issue?: { number?: number; pull_request?: unknown; repository?: { name?: string; owner?: { login?: string } } } };
}

/** The repository an issue-search item belongs to (`…/repos/<owner>/<name>`), or null. */
export function repoOfApiUrl(url: string | undefined): { owner: string; name: string } | null {
  const m = /\/repos\/([^/]+)\/([^/]+)$/.exec(url ?? '');
  return m ? { owner: decodeURIComponent(m[1]!), name: decodeURIComponent(m[2]!) } : null;
}

/** The host's reads for one account (the real seam). */
export function hostPeerGithub(accountId: number): PeerGithub {
  let token: Promise<string> | null = null;
  const tokenOf = (): Promise<string> => (token ??= getAccessToken(accountId));
  // ⚠ Pre-empt the limiter: no request is made while the budget is low or limited.
  const gate = (): void => {
    if (isLimited(accountId) || isBudgetLow(accountId)) {
      throw new PeerReadUnavailable('rate_limited', "GitHub's rate limit is low on this machine, so nothing more is read from GitHub now.");
    }
  };
  const call = async <T>(path: string): Promise<T> => {
    gate();
    try {
      return await ghRestGetFor<T>(await tokenOf(), path);
    } catch (err) {
      throw asUnavailable(err);
    }
  };
  const asUnavailable = (err: unknown): PeerReadUnavailable => {
    if (err instanceof PeerReadUnavailable) return err;
    const rl = isRateLimitError(err);
    if (rl.limited) {
      noteLimited(accountId, rl.resumeAt);
      return new PeerReadUnavailable('rate_limited', "GitHub's rate limit was reached, so nothing more is read from GitHub now.");
    }
    const status = (err as { status?: number } | null)?.status;
    if (status === 404 || status === 410 || status === 451) return new PeerReadUnavailable('not_found', 'GitHub has no such pull request or file here, or this account cannot read it.');
    if (status === 422) return new PeerReadUnavailable('not_found', 'GitHub refused the search.');
    return new PeerReadUnavailable('failed', 'The GitHub read failed.');
  };

  return {
    async pr(owner, name, number) {
      const p = await call<RestPull>(`/repos/${seg(owner)}/${seg(name)}/pulls/${number}`);
      return {
        owner,
        name,
        number: p.number,
        title: p.title ?? '',
        state: p.state === 'open' ? 'open' : p.merged_at || p.merged ? 'merged' : 'closed',
        headRef: p.head?.ref ?? null,
        headSha: p.head?.sha ?? null,
        baseRef: p.base?.ref ?? null,
        author: p.user?.login ?? null,
        body: p.body ?? '',
      };
    },
    async prFiles(owner, name, number, maxFiles) {
      const out: PeerPrFile[] = [];
      for (let page = 1; out.length < maxFiles; page++) {
        gate();
        let got: Awaited<ReturnType<typeof fetchPrFilesPage>>;
        try {
          got = await fetchPrFilesPage(await tokenOf(), seg(owner), seg(name), number, page);
        } catch (err) {
          throw asUnavailable(err);
        }
        for (const f of got.files) {
          out.push({
            path: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            ...(typeof f.patch === 'string' ? { patch: f.patch } : {}),
          });
        }
        if (got.nextPage == null) break;
      }
      return out.slice(0, maxFiles);
    },
    async file(owner, name, ref, path) {
      gate();
      try {
        return await fetchFileAtRef(await tokenOf(), seg(owner), seg(name), path, ref);
      } catch (err) {
        throw asUnavailable(err);
      }
    },
    async searchPrs(query, limit) {
      const q = encodeURIComponent(`is:pr ${query}`);
      const r = await call<RestSearch>(`/search/issues?q=${q}&per_page=${Math.min(Math.max(1, limit), 30)}&sort=updated&order=desc`);
      const out: PeerPrRef[] = [];
      for (const it of r.items ?? []) {
        const repo = repoOfApiUrl(it.repository_url);
        if (!repo || it.pull_request == null) continue;
        out.push({ ...repo, number: it.number, title: it.title ?? '', state: it.state === 'open' ? 'open' : 'closed' });
      }
      return out.slice(0, limit);
    },
    async timelinePrRefs(owner, name, number) {
      const events = await call<RestTimelineEvent[]>(`/repos/${seg(owner)}/${seg(name)}/issues/${number}/timeline?per_page=100`);
      const out: Array<{ owner: string; name: string; number: number }> = [];
      for (const e of events) {
        if (e.event !== 'cross-referenced' && e.event !== 'connected') continue;
        const issue = e.source?.issue;
        const o = issue?.repository?.owner?.login;
        const n = issue?.repository?.name;
        if (issue?.pull_request == null || !o || !n || typeof issue.number !== 'number') continue;
        out.push({ owner: o, name: n, number: issue.number });
      }
      return out;
    },
    async commentBodies(owner, name, number, limit) {
      const rows = await call<Array<{ body?: string | null }>>(
        `/repos/${seg(owner)}/${seg(name)}/issues/${number}/comments?per_page=${Math.min(Math.max(1, limit), 100)}`,
      );
      return rows.map((r) => r.body ?? '').filter((b) => b !== '').slice(0, limit);
    },
  };
}
