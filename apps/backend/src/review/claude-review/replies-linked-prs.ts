import { and, eq, inArray } from 'drizzle-orm';
import type { ReviewRunPeer } from '../../platform/contract.js';
import type { AgentContext } from '../agent-context.js';
import type { PriorFindingForFollowUp } from './follow-up.js';
import { relatedRepoScope } from './related-repos.js';
import { judgeableReplies } from './reply-text.js';
import { discoverGithubPeersCached } from '../peer-tools/discover.js';
import { peerContextForPr } from '../peer-tools/for-pr.js';

// THE PULL REQUESTS A REPLY POINTS TO (docs/CLAUDE-REVIEW.md § The replies pass). "Fixed on the
// backend in FINCO/ledger-metric-backend#556" can only be checked against #556's code, so the replies
// pass checks that PR out, read-only, beside the PR's own: its HEAD while it is open, the DEFAULT
// BRANCH IT WAS MERGED INTO once it is merged (what it landed: its stored `baseRefName`, the
// default branch only when that is unknown or IS the default branch). ⚠ Never assume a merged PR
// reached the default branch: a stacked PR merged into its parent's branch, or a gitflow `develop`,
// did not, and checking out `main` would show the old code and steer the agent to dispute a real
// fix. A base branch that is gone (deleted after the merge) fails to check out, so the link's path is
// null and the prompt's not_checked rule applies. A closed, unmerged PR fixed nothing and is ignored.
//
// ⚠ A REPLY IS UNTRUSTED TEXT. The scanner reads a bounded prefix of each reply with three patterns
// whose every quantifier is bounded (no nesting, no unbounded repetition), so it is linear in the
// text; it returns at most LINKS_PER_REPLY links per reply. A link counts ONLY when it names the
// PR's own repo or a repo RELATED to it in the PR's current workspace (`relatedRepoScope`), and only
// when Limn has that PR stored — else, within the reviewer's ALLOW-LIST (the PR's owner, or a repo this
// machine syncs), read from GitHub (`linkedFromGithub`): nothing here ever makes Limn fetch an arbitrary
// repository. At most
// REPLIES_LINKED_PR_MAX linked PRs per pass, the most severe thread's newest reply first.

/** At most this many linked PRs are checked out per pass. */
export const REPLIES_LINKED_PR_MAX = 2;
/** How much of one reply the scanner reads. */
export const LINK_SCAN_CHARS = 10_000;
/** At most this many links are taken from one reply. */
export const LINKS_PER_REPLY = 8;

/** One link as written: owner and name are absent when the reply left them out (`name#N`, `#N`). */
export interface PrLink {
  owner: string | null;
  name: string | null;
  number: number;
}

// GitHub's own limits: a login is ≤ 39 characters, a repo name ≤ 100, and a PR number here ≤ 7 digits.
const OWNER = '[A-Za-z0-9-]{1,39}';
const NAME = '[A-Za-z0-9._-]{1,100}';
const NUM = '[0-9]{1,7}';
// https://github.com/owner/name/pull/N
const URL_RE = new RegExp(`github\\.com/(${OWNER})/(${NAME})/pull/(${NUM})(?![0-9])`, 'gi');
// owner/name#N or name#N, not glued to a word or a path before it.
const QUALIFIED_RE = new RegExp(`(?<![A-Za-z0-9._/-])(?:(${OWNER})/)?(${NAME})#(${NUM})(?![A-Za-z0-9_])`, 'g');
// #N on its own (this PR's repo), not glued to a word before it (`abc#1`, `##1`, a URL fragment).
const BARE_RE = new RegExp(`(?<![A-Za-z0-9._/#&-])#(${NUM})(?![A-Za-z0-9_])`, 'g');

/**
 * The PR links in one reply, in the order they appear, deduplicated, at most LINKS_PER_REPLY. Pure,
 * linear and bounded (see the header).
 */
export function extractPrLinks(text: string): PrLink[] {
  const t = text.slice(0, LINK_SCAN_CHARS);
  const found: Array<PrLink & { at: number }> = [];
  for (const m of t.matchAll(URL_RE)) found.push({ owner: m[1]!, name: m[2]!, number: Number(m[3]), at: m.index ?? 0 });
  for (const m of t.matchAll(QUALIFIED_RE)) {
    found.push({ owner: m[1] ?? null, name: m[2]!, number: Number(m[3]), at: m.index ?? 0 });
  }
  for (const m of t.matchAll(BARE_RE)) found.push({ owner: null, name: null, number: Number(m[1]), at: m.index ?? 0 });
  found.sort((a, b) => a.at - b.at);
  const out: PrLink[] = [];
  const seen = new Set<string>();
  for (const f of found) {
    if (!(f.number > 0)) continue;
    const key = `${f.owner ?? ''}/${f.name ?? ''}#${f.number}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ owner: f.owner, name: f.name, number: f.number });
    if (out.length >= LINKS_PER_REPLY) break;
  }
  return out;
}

/** A repo a link may name: the PR's own, or one related to it. */
export interface LinkableRepo {
  repoId: number;
  owner: string;
  name: string;
  defaultBranch: string | null;
}

/**
 * Which allowed repo a link names, or null. `owner/name#N` and a URL must name an allowed repo
 * exactly (any case); `name#N` an allowed repo of the PR's own owner; `#N` the PR's own repo. Pure.
 */
export function repoOfLink(link: PrLink, self: LinkableRepo, allowed: readonly LinkableRepo[]): LinkableRepo | null {
  const lc = (s: string): string => s.toLowerCase();
  if (link.name == null) return self;
  const owner = link.owner ?? self.owner;
  return [self, ...allowed].find((r) => lc(r.owner) === lc(owner) && lc(r.name) === lc(link.name!)) ?? null;
}

/** A linked PR the pass checks out. */
export interface LinkedPr {
  // L1, L2 — its ref in the prompt and its checkout's.
  ref: string;
  // The stored PR and repo; null for one read from GitHub (a repo this machine does not sync).
  prId: number | null;
  repoId: number | null;
  owner: string;
  name: string;
  repoFullName: string;
  number: number;
  title: string;
  state: 'open' | 'merged';
  // Open: its head commit (checked out there). Merged: null (the branch it landed on is checked out).
  headSha: string | null;
  defaultBranch: string | null;
  // Merged: the branch it was merged into (its stored base), null when unknown. Open: null.
  mergedInto: string | null;
  // The threads (finding ids) whose replies link it.
  findingIds: number[];
}

/**
 * The branch a merged linked PR is checked out as: the branch it was merged into, or null for the
 * repo's default branch (the base is unknown, or it IS the default branch). Pure.
 */
export function linkedLandedBranch(l: Pick<LinkedPr, 'mergedInto' | 'defaultBranch'>): string | null {
  return l.mergedInto && l.mergedInto !== l.defaultBranch ? l.mergedInto : null;
}

/**
 * The linked PR as a checkout request (`checkOutPeers`): open → its head; merged → the branch it was
 * merged into (`linkedLandedBranch`), the default branch only when that is it or unknown.
 */
export function linkedRunPeer(l: LinkedPr): ReviewRunPeer {
  if (l.state === 'open' && l.headSha) {
    return { ref: l.ref, owner: l.owner, name: l.name, prNumber: l.number, headSha: l.headSha };
  }
  const landed = linkedLandedBranch(l);
  return landed
    ? { ref: l.ref, owner: l.owner, name: l.name, kind: 'branch', branch: landed }
    : { ref: l.ref, owner: l.owner, name: l.name, kind: 'default_branch', branch: l.defaultBranch };
}

/** The linked PRs each thread's replies point to, by finding id (refs only those that were kept). */
export function linkedRefsByFinding(linked: readonly LinkedPr[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const l of linked) {
    for (const id of l.findingIds) out.set(id, [...(out.get(id) ?? []), l.ref]);
  }
  return out;
}

/**
 * The PRs the judged replies link to, at most REPLIES_LINKED_PR_MAX, refs L1… in priority order:
 * `findings` in the order the pass sends them, each thread's NEWEST person's reply first. Only the
 * PR's own repo and its related repos (in its current workspace); only PRs Limn has stored, open or
 * merged, and never the PR itself. DB only. Never throws: a failure costs the linked PRs, never the
 * pass.
 */
export async function linkedPrsFor(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  findings: readonly PriorFindingForFollowUp[],
): Promise<LinkedPr[]> {
  try {
    // Every thread's links first (pure), so a pass with no links reads nothing more.
    const perThread = findings.map((f) => ({
      findingId: f.id,
      links: [...judgeableReplies(f.thread?.replies)]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .flatMap((r) => extractPrLinks(r.body)),
    }));
    if (perThread.every((t) => t.links.length === 0)) return [];
    const scope = await relatedRepoScope(ctx, accountId, prId);
    if (!scope) return [];
    // Every link no stored PR answers, for the GitHub fallback below.
    const unresolved: Array<{ link: PrLink; findingId: number }> = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { pullRequests: prs, repos } = ctx.schema as any;
    const selfRepo = (
      await ctx.db
        .select({ defaultBranch: repos.defaultBranch })
        .from(repos)
        .where(and(eq(repos.id, scope.self.repoId), eq(repos.accountId, accountId)))
        .limit(1)
        .execute()
    )[0] as { defaultBranch: string | null } | undefined;
    const self: LinkableRepo = {
      repoId: scope.self.repoId,
      owner: scope.self.owner,
      name: scope.self.name,
      defaultBranch: selfRepo?.defaultBranch ?? null,
    };
    const allowed: LinkableRepo[] = scope.related.map((r) => ({ repoId: r.id, owner: r.owner, name: r.name, defaultBranch: r.defaultBranch }));
    // Resolve each link to an allowed repo; the wanted (repo, number) pairs, in priority order.
    const wanted: Array<{ repo: LinkableRepo; number: number; findingId: number }> = [];
    for (const t of perThread) {
      for (const l of t.links) {
        const repo = repoOfLink(l, self, allowed);
        if (repo) wanted.push({ repo, number: l.number, findingId: t.findingId });
        else unresolved.push({ link: l, findingId: t.findingId });
      }
    }
    if (wanted.length === 0) return linkedFromGithub(ctx, accountId, prId, self, unresolved, []);
    const rows = (await ctx.db
      .select({ id: prs.id, repoId: prs.repoId, number: prs.number, title: prs.title, state: prs.state, headSha: prs.headSha, baseRefName: prs.baseRefName })
      .from(prs)
      .where(
        and(
          eq(prs.accountId, accountId),
          inArray(prs.repoId, [...new Set(wanted.map((w) => w.repo.repoId))]),
          inArray(prs.number, [...new Set(wanted.map((w) => w.number))]),
        ),
      )
      .execute()) as Array<{ id: number; repoId: number; number: number; title: string | null; state: string; headSha: string | null; baseRefName: string | null }>;
    const byKey = new Map(rows.map((r) => [`${r.repoId}#${r.number}`, r]));
    const out: LinkedPr[] = [];
    for (const w of wanted) {
      const row = byKey.get(`${w.repo.repoId}#${w.number}`);
      if (!row) {
        // Not stored here (an older PR, or a bare #N that is really another repo's): GitHub may know it.
        const isSelf = w.repo.repoId === self.repoId;
        unresolved.push({ link: { owner: isSelf ? null : w.repo.owner, name: isSelf ? null : w.repo.name, number: w.number }, findingId: w.findingId });
        continue;
      }
      if (row.id === prId) continue;
      if (row.state !== 'merged' && !(row.state === 'open' && row.headSha)) continue;
      const have = out.find((o) => o.prId === row.id);
      if (have) {
        if (!have.findingIds.includes(w.findingId)) have.findingIds.push(w.findingId);
        continue;
      }
      if (out.length >= REPLIES_LINKED_PR_MAX) continue;
      out.push({
        ref: `L${out.length + 1}`,
        prId: row.id,
        repoId: w.repo.repoId,
        owner: w.repo.owner,
        name: w.repo.name,
        repoFullName: `${w.repo.owner}/${w.repo.name}`,
        number: row.number,
        title: row.title ?? '',
        state: row.state === 'open' ? 'open' : 'merged',
        headSha: row.state === 'open' ? row.headSha : null,
        defaultBranch: w.repo.defaultBranch,
        mergedInto: row.state === 'merged' ? (row.baseRefName ?? null) : null,
        findingIds: [w.findingId],
      });
    }
    return linkedFromGithub(ctx, accountId, prId, self, unresolved, out);
  } catch (err) {
    ctx.log.warn(`replies check pr ${prId}: linked PRs not read: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

/**
 * THE GITHUB FALLBACK (docs/CLAUDE-REVIEW.md § The replies pass → linked PRs): a link no stored PR
 * answers is read from GitHub through the host, so "fixed in DEFRA/bng-metric-frontend#591" is checked
 * against #591's code even when this machine does not sync that repo.
 *   • `owner/name#N` and URLs: only within the allow-list (the PR's owner, or a repo this machine syncs —
 *     review/peer-tools/session.ts `peerAllowList`); anything else is ignored, never fetched.
 *   • a bare `#N` this repo has no PR for: the PR numbered N among the PRs that go with this one on
 *     GitHub (same branch, links, ticket key; review/peer-tools/discover.ts, cached), since a reply on a
 *     backend PR often writes the frontend PR's number bare.
 * Open PRs are checked out at their head, merged ones at the branch they landed on (as stored links are).
 * Up to REPLIES_LINKED_PR_MAX in all, after the stored ones. Never throws.
 */
async function linkedFromGithub(
  ctx: AgentContext,
  accountId: number,
  prId: number,
  self: LinkableRepo,
  unresolved: ReadonlyArray<{ link: PrLink; findingId: number }>,
  out: LinkedPr[],
): Promise<LinkedPr[]> {
  if (unresolved.length === 0 || out.length >= REPLIES_LINKED_PR_MAX) return out;
  try {
    const pc = await peerContextForPr(ctx, accountId, prId);
    if (!pc) return out;
    let discovered: Awaited<ReturnType<typeof discoverGithubPeersCached>> | null = null;
    const keyOf = (o: string, n: string, num: number): string => `${o}/${n}#${num}`.toLowerCase();
    const have = new Map(out.map((o) => [keyOf(o.owner, o.name, o.number), o]));
    for (const u of unresolved) {
      let target: { owner: string; name: string; number: number } | null = null;
      if (u.link.name != null) {
        const owner = u.link.owner ?? self.owner;
        if (pc.allows(owner, u.link.name)) target = { owner, name: u.link.name, number: u.link.number };
      } else {
        discovered ??= await discoverGithubPeersCached(accountId, pc.headSha, pc.github, {
          reviewed: pc.reviewed,
          ticketKeys: pc.ticketKeys,
          allows: pc.allows,
          max: 4,
          withFiles: false,
        });
        const hit = discovered.peers.find((d) => d.number === u.link.number);
        if (hit) target = { owner: hit.owner, name: hit.name, number: hit.number };
      }
      if (!target) continue;
      const k = keyOf(target.owner, target.name, target.number);
      const prior = have.get(k);
      if (prior) {
        if (!prior.findingIds.includes(u.findingId)) prior.findingIds.push(u.findingId);
        continue;
      }
      if (out.length >= REPLIES_LINKED_PR_MAX) continue;
      let meta;
      try {
        meta = await pc.github.pr(target.owner, target.name, target.number);
      } catch {
        continue;
      }
      if (meta.state === 'closed' || (meta.state === 'open' && !meta.headSha)) continue;
      const isSelfRepo = target.owner.toLowerCase() === self.owner.toLowerCase() && target.name.toLowerCase() === self.name.toLowerCase();
      if (isSelfRepo && target.number === pc.reviewed.number) continue;
      const l: LinkedPr = {
        ref: `L${out.length + 1}`,
        prId: null,
        repoId: null,
        owner: target.owner,
        name: target.name,
        repoFullName: `${target.owner}/${target.name}`,
        number: target.number,
        title: meta.title,
        state: meta.state,
        headSha: meta.state === 'open' ? meta.headSha : null,
        defaultBranch: isSelfRepo ? self.defaultBranch : null,
        mergedInto: meta.state === 'merged' ? meta.baseRef : null,
        findingIds: [u.findingId],
      };
      out.push(l);
      have.set(k, l);
    }
    return out;
  } catch (err) {
    ctx.log.warn(`replies check pr ${prId}: linked PRs on GitHub not read: ${err instanceof Error ? err.message : String(err)}`);
    return out;
  }
}
