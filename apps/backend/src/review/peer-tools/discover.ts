// FINDING A PR'S COMPANIONS ON GITHUB (docs/CLAUDE-REVIEW.md § Peers → Found on GitHub).
//
// The local sources (the tracker's ticket peers, Settings' related repos) need this machine to be set
// up: a tracker, the other repo synced, a relation saved. A review must not depend on that, so when
// they find nothing, the host asks GitHub, in this order (each rule is cheap and its own signal):
//
//   1. SAME BRANCH  — PRs whose head branch has the same name, across the PR's owner
//                     (`is:pr head:<branch> org:<owner>`; open or merged are kept). A backend PR and its frontend PR on
//                     `BMD-847-intervention-type-invalid` are the incident this exists for.
//   2. LINKED       — PRs GitHub lists on the PR's timeline as cross-referencing or connected, and
//                     `owner/repo#N` / pull-request URLs in its description and first comments.
//   3. SAME TICKET  — PRs whose TITLE carries one of the PR's ticket keys, across the owner.
//
// ⚠ ONLY ALLOW-LISTED REPOS (`allows`: the reviewed PR's owner, or a repo this machine syncs). A link to
//   any other owner is ignored, so untrusted text never makes Ensemble read an arbitrary repository.
// ⚠ NEVER THROWS: peer context is optional. A failed read (rate limit pre-empted, 404, a search refusal)
//   costs that rule only, and `searched` still says what was looked for, so the prompt can say it.
// ⚠ Bounded: at most 3 searches, one timeline read, one comments read, and two reads per kept peer
//   (meta, files), and never more peers than `max`. Results are cached per (PR, head) for 10 minutes,
//   so a review, its replies pass and a Check run share one discovery.
import { extractPrLinks } from '../claude-review/replies-linked-prs.js';
import { PeerReadUnavailable, type PeerGithub } from './github.js';

export type DiscoveredMatch = 'same_branch' | 'linked' | 'same_ticket';

export interface DiscoveredPeer {
  owner: string;
  name: string;
  number: number;
  title: string;
  state: 'open' | 'merged';
  headRef: string | null;
  headSha: string | null;
  baseRef: string | null;
  /** Its changed files' paths (first 100), [] when not read. */
  files: string[];
  match: DiscoveredMatch;
}

export interface ReviewedPr {
  owner: string;
  name: string;
  number: number;
  branch: string | null;
  title: string;
  body: string | null;
}

export interface DiscoverOptions {
  reviewed: ReviewedPr;
  ticketKeys: readonly string[];
  /** May this repo be read? (the reviewed PR's owner, or a synced repo) */
  allows(owner: string, name: string): boolean;
  /** Already a peer from a local source (skip it). */
  skip?(owner: string, name: string, number: number): boolean;
  max: number;
  /** Read each kept peer's changed files too (one more read each). Default true. */
  withFiles?: boolean;
}

export interface DiscoverResult {
  peers: DiscoveredPeer[];
  /** What was looked for, in plain words (for the prompt when nothing turned up). */
  searched: string[];
}

/** A branch name worth searching for: not a default-looking branch, and plain characters only. */
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const COMMON_BRANCHES = new Set(['main', 'master', 'develop', 'development', 'dev', 'trunk', 'staging', 'release']);
/** A ticket key as a tracker writes it (`BMD-847`). */
export const TICKET_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,19}-[0-9]{1,7}$/;
/** An owner login (GitHub's rule). */
const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;

export function searchableBranch(branch: string | null | undefined): string | null {
  const b = branch?.trim();
  if (!b || !BRANCH_RE.test(b) || COMMON_BRANCHES.has(b.toLowerCase())) return null;
  return b;
}

const MAX_TICKET_SEARCHES = 2;
const COMMENTS_SCANNED = 30;
const BODY_SCAN_CHARS = 20_000;
const FILES_READ = 100;

/**
 * Search PRs across the owner: `org:` first, then `user:` when GitHub refuses (`org:` names only an
 * organisation, so a personal account's repos need `user:`).
 */
export async function searchAcrossOwner(github: PeerGithub, owner: string, query: string, limit: number) {
  if (!OWNER_RE.test(owner)) return [];
  try {
    return await github.searchPrs(`${query} org:${owner}`, limit);
  } catch (err) {
    if (err instanceof PeerReadUnavailable && err.reason === 'not_found') return github.searchPrs(`${query} user:${owner}`, limit);
    throw err;
  }
}

const key = (o: string, n: string, num: number): string => `${o}/${n}#${num}`.toLowerCase();

interface Candidate {
  owner: string;
  name: string;
  number: number;
  match: DiscoveredMatch;
}

/** The discovery itself (see the header). Never throws. */
export async function discoverGithubPeers(github: PeerGithub, opts: DiscoverOptions): Promise<DiscoverResult> {
  const { reviewed } = opts;
  const searched: string[] = [];
  const candidates: Candidate[] = [];
  const seen = new Set<string>([key(reviewed.owner, reviewed.name, reviewed.number)]);
  let stop = false;
  const add = (c: Candidate): void => {
    const k = key(c.owner, c.name, c.number);
    if (seen.has(k)) return;
    seen.add(k);
    // Other repositories only: a PR in the same repository is not cross-repo context.
    if (c.owner.toLowerCase() === reviewed.owner.toLowerCase() && c.name.toLowerCase() === reviewed.name.toLowerCase()) return;
    if (!opts.allows(c.owner, c.name)) return;
    if (opts.skip?.(c.owner, c.name, c.number)) return;
    candidates.push(c);
  };
  const guarded = async (what: () => Promise<void>): Promise<void> => {
    if (stop) return;
    try {
      await what();
    } catch (err) {
      // A pre-empted rate limit ends the discovery: every later read would be refused too.
      if (err instanceof PeerReadUnavailable && err.reason === 'rate_limited') stop = true;
    }
  };

  // 1. Same branch name across the owner.
  const branch = searchableBranch(reviewed.branch);
  if (branch) {
    searched.push(`pull requests on the branch "${branch}" in ${reviewed.owner}`);
    await guarded(async () => {
      for (const r of await searchAcrossOwner(github, reviewed.owner, `head:${branch}`, 10)) {
        add({ owner: r.owner, name: r.name, number: r.number, match: 'same_branch' });
      }
    });
  }

  // 2. Links: the timeline (GitHub's own cross-references), then the description and first comments.
  if (candidates.length < opts.max) {
    searched.push('pull requests linked from or to this one');
    await guarded(async () => {
      for (const r of await github.timelinePrRefs(reviewed.owner, reviewed.name, reviewed.number)) add({ ...r, match: 'linked' });
    });
    const texts: string[] = [(reviewed.body ?? '').slice(0, BODY_SCAN_CHARS)];
    await guarded(async () => {
      texts.push(...(await github.commentBodies(reviewed.owner, reviewed.name, reviewed.number, COMMENTS_SCANNED)));
    });
    for (const t of texts) {
      for (const l of extractPrLinks(t)) {
        // A bare #N is this repository's: not cross-repo context. `name#N` is the same owner's repo.
        if (l.name == null) continue;
        add({ owner: l.owner ?? reviewed.owner, name: l.name, number: l.number, match: 'linked' });
      }
    }
  }

  // 3. The ticket keys in PR titles across the owner.
  const keys = [...new Set(opts.ticketKeys.filter((k) => TICKET_KEY_RE.test(k)).map((k) => k.toUpperCase()))].slice(0, MAX_TICKET_SEARCHES);
  for (const k of keys) {
    if (candidates.length >= opts.max) break;
    searched.push(`pull requests with ${k} in the title in ${reviewed.owner}`);
    await guarded(async () => {
      for (const r of await searchAcrossOwner(github, reviewed.owner, `"${k}" in:title`, 10)) {
        // The search matches words, not the key exactly: keep only titles that carry it.
        if (r.title.toUpperCase().includes(k)) add({ owner: r.owner, name: r.name, number: r.number, match: 'same_ticket' });
      }
    });
  }

  // Each kept candidate's head and state (open or merged only; a closed PR changed nothing), then files.
  const peers: DiscoveredPeer[] = [];
  for (const c of candidates) {
    if (peers.length >= opts.max || stop) break;
    await guarded(async () => {
      const meta = await github.pr(c.owner, c.name, c.number);
      if (meta.state === 'closed') return;
      if (meta.state === 'open' && !meta.headSha) return;
      let files: string[] = [];
      if (opts.withFiles !== false) {
        try {
          files = (await github.prFiles(c.owner, c.name, c.number, FILES_READ)).map((f) => f.path);
        } catch {
          files = [];
        }
      }
      peers.push({
        owner: meta.owner,
        name: meta.name,
        number: meta.number,
        title: meta.title,
        state: meta.state,
        headRef: meta.headRef,
        headSha: meta.headSha,
        baseRef: meta.baseRef,
        files,
        match: c.match,
      });
    });
  }
  return { peers, searched };
}

// ── A short cache, so a review, its replies pass and a Check run share one discovery ────────────

const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; result: DiscoverResult }>();

/** `discoverGithubPeers`, cached per (account, PR, head) for 10 minutes. Never throws. */
export async function discoverGithubPeersCached(
  accountId: number,
  headSha: string | null,
  github: PeerGithub,
  opts: DiscoverOptions,
  nowMs = Date.now(),
): Promise<DiscoverResult> {
  const k = `${accountId}:${key(opts.reviewed.owner, opts.reviewed.name, opts.reviewed.number)}@${headSha ?? ''}:${opts.max}`;
  const hit = cache.get(k);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.result;
  const result = await discoverGithubPeers(github, opts);
  cache.delete(k);
  cache.set(k, { at: nowMs, result });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return result;
}

/** Tests only. */
export function clearDiscoveryCache(): void {
  cache.clear();
}
