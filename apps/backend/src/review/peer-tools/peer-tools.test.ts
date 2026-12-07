// THE REVIEWER'S VIEW OF OTHER PRs (docs/CLAUDE-REVIEW.md § Peers): discovery on GitHub with no local
// setup, the lookup tools' allow-list and caps, what they record, and the Codex socket + hook that
// carry them. The PR #760 / #591 same-branch incident is the fixture.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { discoverGithubPeers, searchableBranch } from './discover.js';
import { PeerReadUnavailable, type PeerGithub, type PeerPrFile, type PeerPrMeta } from './github.js';
import {
  createPeerLookup,
  isSafeRef,
  parsePrRef,
  peerAllowList,
  PEER_LOOKUP_DIFF_CHARS,
  PEER_LOOKUP_FILE_LINES,
  PEER_LOOKUP_MAX_CALLS,
  PEER_LOOKUP_TOOL_NAMES,
} from './session.js';
import { HOST_LOOKUP_TOOLS, decideCodexToolCall } from '../../ai/codex/hook-rule.js';
import { hostToolRequest, startHostToolServer } from '../../ai/codex/host-tools.js';
import { withOnDemandReads } from '../claude-review/manager.js';

interface Fixture {
  reviewed: { owner: string; name: string; number: number; branch: string; title: string; body: string };
  prs: Record<string, { title: string; state: 'open' | 'merged' | 'closed'; headRef: string; headSha: string; baseRef: string; files: PeerPrFile[] }>;
  searches: Record<string, string[]>;
}
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/bmd-847-same-branch.json', import.meta.url), 'utf8')) as Fixture;

/** A GitHub that knows the fixture's PRs and searches, and counts what it was asked. */
function fakeGithub(over: Partial<PeerGithub> = {}) {
  const asked: string[] = [];
  const split = (k: string) => {
    const m = /^([^/]+)\/([^#]+)#(\d+)$/.exec(k)!;
    return { owner: m[1]!, name: m[2]!, number: Number(m[3]) };
  };
  const gh: PeerGithub = {
    async pr(owner, name, number) {
      asked.push(`pr ${owner}/${name}#${number}`);
      const p = fx.prs[`${owner}/${name}#${number}`];
      if (!p) throw new PeerReadUnavailable('not_found', 'no such PR');
      const meta: PeerPrMeta = { owner, name, number, title: p.title, state: p.state, headRef: p.headRef, headSha: p.headSha, baseRef: p.baseRef, author: 'someone', body: 'Body' };
      return meta;
    },
    async prFiles(owner, name, number) {
      asked.push(`files ${owner}/${name}#${number}`);
      return fx.prs[`${owner}/${name}#${number}`]?.files ?? [];
    },
    async file(owner, name, ref, path) {
      asked.push(`file ${owner}/${name}@${ref}:${path}`);
      return { kind: 'text', text: Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n') };
    },
    async searchPrs(query) {
      asked.push(`search ${query}`);
      return (fx.searches[query] ?? []).map((k) => ({ ...split(k), title: fx.prs[k]!.title, state: 'open' as const }));
    },
    async timelinePrRefs() {
      asked.push('timeline');
      return [];
    },
    async commentBodies() {
      asked.push('comments');
      return [];
    },
    ...over,
  };
  return { gh, asked };
}

const allowsDefra = peerAllowList('DEFRA', []);

describe('discovery on GitHub with NO local setup (no tracker, no related repos, frontend not synced)', () => {
  it('finds the frontend PR on the same branch (#760 → #591)', async () => {
    const { gh } = fakeGithub();
    const r = await discoverGithubPeers(gh, { reviewed: fx.reviewed, ticketKeys: ['BMD-847'], allows: allowsDefra, max: 4 });
    expect(r.peers).toHaveLength(1);
    expect(r.peers[0]).toMatchObject({ owner: 'DEFRA', name: 'bng-metric-frontend', number: 591, match: 'same_branch', state: 'open' });
    expect(r.peers[0]!.files).toEqual(['src/server/upload/error-messages.js']);
    // The PR itself is never its own peer.
    expect(r.peers.some((p) => p.number === 760)).toBe(false);
  });

  it('says what it searched when nothing turns up', async () => {
    const { gh } = fakeGithub({ searchPrs: async () => [] });
    const r = await discoverGithubPeers(gh, { reviewed: fx.reviewed, ticketKeys: ['BMD-847'], allows: allowsDefra, max: 4 });
    expect(r.peers).toEqual([]);
    expect(r.searched.join(' | ')).toMatch(/branch "BMD-847-intervention-type-invalid" in DEFRA/);
    expect(r.searched.join(' | ')).toMatch(/BMD-847 in the title/);
  });

  it('ignores another owner, even when a link names it', async () => {
    const { gh, asked } = fakeGithub({
      searchPrs: async () => [{ owner: 'evil', name: 'repo', number: 1, title: 'x', state: 'open' }],
      commentBodies: async () => ['see evil/repo#2 and https://github.com/evil/repo/pull/3'],
    });
    const r = await discoverGithubPeers(gh, { reviewed: fx.reviewed, ticketKeys: [], allows: allowsDefra, max: 4 });
    expect(r.peers).toEqual([]);
    expect(asked.some((a) => a.includes('evil'))).toBe(false);
  });

  it('a pre-empted rate limit ends the walk without throwing', async () => {
    const { gh, asked } = fakeGithub({
      searchPrs: async () => {
        throw new PeerReadUnavailable('rate_limited', 'low');
      },
    });
    const r = await discoverGithubPeers(gh, { reviewed: fx.reviewed, ticketKeys: ['BMD-847'], allows: allowsDefra, max: 4 });
    expect(r.peers).toEqual([]);
    expect(asked).not.toContain('timeline');
  });

  it('never searches a default-looking branch', () => {
    expect(searchableBranch('main')).toBeNull();
    expect(searchableBranch('develop')).toBeNull();
    expect(searchableBranch('BMD-847-x')).toBe('BMD-847-x');
    expect(searchableBranch('a b')).toBeNull();
  });
});

describe('the lookup tools', () => {
  const lookup = (over: Partial<PeerGithub> = {}, maxCalls?: number) => {
    const { gh, asked } = fakeGithub(over);
    const l = createPeerLookup({ github: gh, reviewed: fx.reviewed, ticketKeys: ['BMD-847'], allows: allowsDefra, ...(maxCalls ? { maxCalls } : {}) });
    const tool = (n: string) => l.tools.find((t) => t.name === n)!;
    return { l, tool, asked };
  };

  it('offers exactly the three names the Codex hook allows', () => {
    expect([...PEER_LOOKUP_TOOL_NAMES].sort()).toEqual([...HOST_LOOKUP_TOOLS].sort());
    expect(lookup().l.tools.map((t) => t.name)).toEqual([...PEER_LOOKUP_TOOL_NAMES]);
  });

  it('read_pr reads an allowed PR, fenced, and records it as on_demand', async () => {
    const { l, tool } = lookup();
    const r = await tool('read_pr').handle({ pr: 'DEFRA/bng-metric-frontend#591' });
    expect(r.isError).toBeUndefined();
    expect(r.text).toMatch(/written by other people/);
    expect(r.text).toMatch(/error-messages\.js/);
    expect(r.text).toMatch(/intervention-type-invalid/);
    expect(l.reads()).toEqual([
      { repoFullName: 'DEFRA/bng-metric-frontend', kind: 'pr', source: 'on_demand', number: 591, branch: 'BMD-847-intervention-type-invalid' },
    ]);
  });

  it('refuses a repository outside the owner allow-list, without a GitHub read', async () => {
    const { l, tool, asked } = lookup();
    const r = await tool('read_pr').handle({ pr: 'https://github.com/other-org/app/pull/5' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not readable here/);
    const f = await tool('read_file_at_ref').handle({ repo: 'other-org/app', ref: 'main', file: 'a.js' });
    expect(f.isError).toBe(true);
    expect(asked).toEqual([]);
    expect(l.reads()).toEqual([]);
  });

  it('a synced repository of another owner is allowed', () => {
    const allows = peerAllowList('DEFRA', ['acme/shared-lib']);
    expect(allows('acme', 'shared-lib')).toBe(true);
    expect(allows('ACME', 'Shared-Lib')).toBe(true);
    expect(allows('acme', 'other')).toBe(false);
    expect(allows('defra', 'anything')).toBe(true);
  });

  it('caps the number of calls in a run', async () => {
    const { l, tool } = lookup({}, 2);
    await tool('read_pr').handle({ pr: 'DEFRA/bng-metric-frontend#591' });
    await tool('find_related_prs').handle({});
    const third = await tool('read_pr').handle({ pr: 'DEFRA/bng-metric-frontend#591' });
    expect(third.isError).toBe(true);
    expect(third.text).toMatch(/limit/);
    expect(l.calls()).toBe(2);
    expect(PEER_LOOKUP_MAX_CALLS).toBeGreaterThan(2);
  });

  it('caps the diff excerpt and the lines of a file', async () => {
    const big: PeerPrFile[] = Array.from({ length: 20 }, (_, i) => ({ path: `f${i}.js`, status: 'modified', additions: 1, deletions: 0, patch: 'x'.repeat(4000) }));
    const { tool } = lookup({ prFiles: async () => big });
    const r = await tool('read_pr').handle({ pr: 'DEFRA/bng-metric-frontend#591' });
    const shown = (r.text.match(/^--- f\d+\.js$/gm) ?? []).length;
    expect(shown * 4000).toBeLessThanOrEqual(PEER_LOOKUP_DIFF_CHARS);
    expect(r.text).toMatch(/more file\(s\) is not shown/);
    const f = await tool('read_file_at_ref').handle({ repo: 'DEFRA/bng-metric-frontend', ref: 'bbbb591', file: 'src/a.js' });
    expect(f.text).toMatch(new RegExp(`^${PEER_LOOKUP_FILE_LINES}\\tline ${PEER_LOOKUP_FILE_LINES}$`, 'm'));
    expect(f.text).not.toMatch(new RegExp(`^${PEER_LOOKUP_FILE_LINES + 1}\\t`, 'm'));
    expect(f.text).toMatch(/pass start_line to read on/);
  });

  it('refuses unsafe refs and paths', async () => {
    const { tool, asked } = lookup();
    expect((await tool('read_file_at_ref').handle({ repo: 'DEFRA/x', ref: '../etc', file: 'a' })).isError).toBe(true);
    expect((await tool('read_file_at_ref').handle({ repo: 'DEFRA/x', ref: 'main', file: '../../etc/passwd' })).isError).toBe(true);
    expect((await tool('find_related_prs').handle({ ticket: 'not a key; rm -rf' })).isError).toBe(true);
    expect(asked.some((a) => a.startsWith('file'))).toBe(false);
    expect(isSafeRef('-x')).toBe(false);
    expect(isSafeRef('feature/BMD-847')).toBe(true);
  });

  it('find_related_prs lists the same-branch PR and what it searched', async () => {
    const { tool } = lookup();
    const r = await tool('find_related_prs').handle({});
    expect(r.text).toMatch(/DEFRA\/bng-metric-frontend#591 \(open; same branch\)/);
    expect(r.text).toMatch(/Searched:/);
  });

  it('a GitHub failure is a plain refusal, never a throw', async () => {
    const { tool } = lookup({
      pr: async () => {
        throw new PeerReadUnavailable('rate_limited', "GitHub's rate limit is low on this machine.");
      },
    });
    const r = await tool('read_pr').handle({ pr: 'DEFRA/bng-metric-frontend#591' });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/rate limit/);
  });

  it('parses PR references', () => {
    expect(parsePrRef('DEFRA/bng-metric-frontend#591')).toEqual({ owner: 'DEFRA', name: 'bng-metric-frontend', number: 591 });
    expect(parsePrRef('https://github.com/DEFRA/bng-metric-frontend/pull/591/files')).toEqual({ owner: 'DEFRA', name: 'bng-metric-frontend', number: 591 });
    expect(parsePrRef('#591')).toBeNull();
  });

  it('on-demand reads follow what the run was handed, each once', () => {
    const handed = [{ repoFullName: 'DEFRA/bng-metric-frontend', kind: 'pr' as const, source: 'discovered' as const, number: 591, branch: null }];
    const reads = () => [
      { repoFullName: 'DEFRA/bng-metric-frontend', kind: 'pr' as const, source: 'on_demand' as const, number: 591, branch: 'b' },
      { repoFullName: 'DEFRA/other', kind: 'pr' as const, source: 'on_demand' as const, number: 3, branch: null },
    ];
    expect(withOnDemandReads(handed, { reads }).map((r) => `${r.repoFullName}#${r.number}:${r.source}`)).toEqual([
      'DEFRA/bng-metric-frontend#591:discovered',
      'DEFRA/other#3:on_demand',
    ]);
  });
});

describe('Codex: the host socket and the hook', () => {
  it('answers list and call with the token, and refuses without it', async () => {
    const server = await startHostToolServer([
      { name: 'read_pr', description: 'd', inputSchema: { type: 'object' }, handle: async (a) => ({ text: `got ${JSON.stringify(a)}` }) },
    ]);
    try {
      const list = (await hostToolRequest(server, { op: 'list' })) as { tools: Array<{ name: string }> };
      expect(list.tools.map((t) => t.name)).toEqual(['read_pr']);
      expect(await hostToolRequest(server, { op: 'call', name: 'read_pr', args: { pr: 'a/b#1' } })).toEqual({ text: 'got {"pr":"a/b#1"}' });
      expect(await hostToolRequest(server, { op: 'call', name: 'nope', args: {} })).toMatchObject({ isError: true });
      expect(await hostToolRequest({ socket: server.socket, token: 'wrong' }, { op: 'list' })).toMatchObject({ isError: true, text: 'Refused.' });
    } finally {
      await server.close();
    }
  });

  it('the hook allows the lookup tools by name and denies any other workspace tool name', () => {
    const roots = { read: ['/tmp'], write: [] };
    for (const n of PEER_LOOKUP_TOOL_NAMES) expect(decideCodexToolCall(`mcp__workspace__${n}`, { pr: 'a/b#1' }, roots, null)).toEqual({ allow: true });
    expect(decideCodexToolCall('mcp__workspace__fetch_url', {}, roots, null).allow).toBe(false);
    expect(decideCodexToolCall('mcp__workspace__run_check', {}, roots, null).allow).toBe(false);
    expect(decideCodexToolCall('mcp__other__read_pr', {}, roots, null).allow).toBe(false);
    expect(decideCodexToolCall('mcp__workspace__read_file', { path: '/etc/passwd' }, roots, null).allow).toBe(false);
  });
});
