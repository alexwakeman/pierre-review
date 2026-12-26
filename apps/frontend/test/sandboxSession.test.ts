// THE BUILD TAB'S SESSION HALF (lib/sandboxSession.ts; docs/SANDBOX.md § Sessions) and Settings →
// Sandbox's form (components/settings/sandboxSettingsForm.ts).
//
// Pins: the stream fold (snapshot first; boot/item/network upserts by key; partial text appended and
// dropped when the whole message arrives or the turn ends; `done` closes), which frames re-read the query,
// the merge (the stream owns what it streams while the read says live; a closed read wins), the phase
// words and step line, which buttons a phase offers, the Network rows (blocked first) and the Allow
// rule; the settings draft → the WHOLE PUT body, the dirty test, and the memory ticks.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/sandboxSession.test.ts
import { describe, expect, it } from 'vitest';
import type { SandboxMemoryProject, SandboxNetworkEntry, SandboxWorkspaceSettings, StoryBuildSession } from '@pierre-review/shared';
import {
  applySessionEvent,
  bootProgress,
  EMPTY_SESSION_STREAM,
  mergeSessionViews,
  networkAllowRule,
  networkRows,
  sessionCanDiscard,
  sessionCanSend,
  sessionCanStartBuild,
  sessionClosedForGood,
  sessionEventNeedsRefetch,
  sessionStatusLine,
  sessionSteps,
  sessionTurnRunning,
  shortBytes,
  visiblePartialText,
} from '../src/lib/sandboxSession.js';
import { addComposePicks, sandboxBodyOf, sandboxDraftDirty, sandboxDraftOf, sandboxDraftProblem, sandboxMemoryTicks } from '../src/components/settings/sandboxSettingsForm.js';

const at = '2026-11-07T10:00:00.000Z';

function session(o: Partial<StoryBuildSession> = {}): StoryBuildSession {
  return {
    phase: 'ready',
    runtime: 'docker',
    runtimeNote: null,
    provider: 'claude',
    model: 'claude-sonnet-5-6',
    effort: null,
    agentState: 'ready',
    mode: 'chat',
    live: true,
    resumable: false,
    boot: [],
    notes: [],
    conversation: [],
    repos: [],
    startDir: null,
    credentialLine: null,
    services: null,
    network: [],
    spend: { costUsd: 0.1, inputTokens: 10, outputTokens: 5, turns: 1 },
    idleCloseAt: null,
    ticket: { criteria: ['AC1: A button.'], openPoints: [] },
    plan: null,
    ...o,
  };
}

const net = (o: Partial<SandboxNetworkEntry>): SandboxNetworkEntry => ({
  key: o.host ?? 'k',
  source: null,
  host: 'api.anthropic.com',
  port: 443,
  allowed: true,
  reason: null,
  via: 'forward',
  count: 1,
  up: 0,
  down: 0,
  lastStatus: 200,
  firstAt: at,
  lastAt: at,
  ...o,
});

describe('the stream fold', () => {
  it('ignores changes before the snapshot, but keeps partial text', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'phase', phase: 'chatting', error: null });
    expect(s.session).toBeNull();
    s = applySessionEvent(s, { type: 'agent', event: { type: 'text', messageId: 'a', partial: true, text: 'Hel' } });
    expect(s.partials.get('a')).toBe('Hel');
  });

  it('live screenshots: a shots frame replaces the list, and the stream owns it over the read', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'snapshot', session: session({ phase: 'building' }) });
    const shots = [{ sha: 'b'.repeat(64), name: 'b.png', at }, { sha: 'a'.repeat(64), name: 'a.png', at }];
    s = applySessionEvent(s, { type: 'shots', shots });
    expect(s.session?.liveShots).toEqual(shots);
    expect(mergeSessionViews(session({ phase: 'building', live: true }), s.session)?.liveShots).toEqual(shots);
    expect(mergeSessionViews(session({ phase: 'building', live: true, liveShots: [shots[1]!] }), session({ phase: 'building', live: true }))?.liveShots).toEqual([shots[1]]);
  });

  it('AI Fix item progress: a fix_progress frame replaces it, the stream owns it over the read, a cleared one stays cleared', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'snapshot', session: session({ phase: 'building' }) });
    const progress = { items: [{ ref: 'F1', state: 'fixed' as const, reason: null, at }], updates: 1, dropped: 0 };
    s = applySessionEvent(s, { type: 'fix_progress', progress });
    expect(s.session?.fixProgress).toEqual(progress);
    expect(mergeSessionViews(session({ phase: 'building', live: true }), s.session)?.fixProgress).toEqual(progress);
    // The read (a reload) carries it when the stream has none yet.
    expect(mergeSessionViews(session({ phase: 'building', live: true, fixProgress: progress }), session({ phase: 'building', live: true }))?.fixProgress).toEqual(progress);
    const cleared = { items: [], updates: 0, dropped: 0 };
    s = applySessionEvent(s, { type: 'fix_progress', progress: cleared });
    expect(mergeSessionViews(session({ phase: 'building', live: true, fixProgress: progress }), s.session)?.fixProgress).toEqual(cleared);
  });

  it('upserts boot steps, items and network rows by key, and appends deltas', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'snapshot', session: session({ phase: 'booting' }) });
    s = applySessionEvent(s, { type: 'boot', step: { key: 'runtime', label: 'Finding', state: 'running', detail: null } });
    s = applySessionEvent(s, { type: 'boot', step: { key: 'runtime', label: 'Finding', state: 'done', detail: 'colima' } });
    s = applySessionEvent(s, { type: 'boot', step: { key: 'image', label: 'Image', state: 'running', detail: null } });
    expect(s.session?.boot.map((b) => `${b.key}:${b.state}`)).toEqual(['runtime:done', 'image:running']);

    s = applySessionEvent(s, { type: 'phase', phase: 'chatting', error: null });
    s = applySessionEvent(s, { type: 'agent', event: { type: 'text', messageId: 'm1', partial: true, text: 'Two ' } });
    s = applySessionEvent(s, { type: 'agent', event: { type: 'text', messageId: 'm1', partial: true, text: 'files.' } });
    expect(s.partials.get('m1')).toBe('Two files.');
    s = applySessionEvent(s, { type: 'item', item: { kind: 'tool', id: 't1', tool: 'Bash', summary: 'ls', ok: null, output: null, at } });
    s = applySessionEvent(s, { type: 'item', item: { kind: 'tool', id: 't1', tool: 'Bash', summary: 'ls', ok: true, output: 'a\nb', at } });
    s = applySessionEvent(s, { type: 'item', item: { kind: 'agent', id: 'm-m1', text: 'Two files.', at } });
    expect(s.session?.conversation.map((c) => c.id)).toEqual(['t1', 'm-m1']);
    expect(s.session?.conversation[0]).toMatchObject({ ok: true, output: 'a\nb' });
    expect(s.partials.has('m1')).toBe(false);

    s = applySessionEvent(s, { type: 'network', entry: net({ key: 'x', count: 1 }) });
    s = applySessionEvent(s, { type: 'network', entry: net({ key: 'x', count: 4 }) });
    expect(s.session?.network).toHaveLength(1);
    expect(s.session?.network[0]?.count).toBe(4);
  });

  it('drops the words in flight when a turn ends, and closes on done', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'snapshot', session: session({ phase: 'chatting', agentState: 'working' }) });
    s = applySessionEvent(s, { type: 'agent', event: { type: 'text', messageId: 'z', partial: true, text: 'half' } });
    s = applySessionEvent(s, { type: 'item', item: { kind: 'turn', id: 'e1', turn: 1, mode: 'chat', outcome: 'interrupted', costUsd: 0.01, at } });
    expect(s.partials.size).toBe(0);
    s = applySessionEvent(s, { type: 'agent', event: { type: 'status', state: 'ready', mode: 'build', detail: null } });
    expect(s.session).toMatchObject({ agentState: 'ready', mode: 'build' });
    s = applySessionEvent(s, { type: 'done' });
    expect(s.done).toBe(true);
    expect(s.session).toMatchObject({ live: false, agentState: null });
  });

  it('keeps a failed phase error line', () => {
    let s = applySessionEvent(EMPTY_SESSION_STREAM, { type: 'snapshot', session: session({ phase: 'booting' }) });
    s = applySessionEvent(s, { type: 'phase', phase: 'failed', error: 'Docker is not running.' });
    expect(s.error).toBe('Docker is not running.');
    expect(sessionStatusLine(s.session!, s.error)).toBe('Docker is not running.');
  });

  it('re-reads the query on a phase, a turn end and done only', () => {
    expect(sessionEventNeedsRefetch({ type: 'phase', phase: 'built', error: null })).toBe(true);
    expect(sessionEventNeedsRefetch({ type: 'done' })).toBe(true);
    expect(sessionEventNeedsRefetch({ type: 'item', item: { kind: 'turn', id: 'e', turn: 1, mode: 'build', outcome: 'completed', costUsd: null, at } })).toBe(true);
    expect(sessionEventNeedsRefetch({ type: 'item', item: { kind: 'notice', id: 'n', text: 'x', at } })).toBe(false);
    // Plan first: the planned PRs live on the build, so their frame brings the read again.
    expect(sessionEventNeedsRefetch({ type: 'prs', prs: [] })).toBe(true);
    expect(sessionEventNeedsRefetch({ type: 'agent', event: { type: 'text', messageId: 'a', partial: true, text: 'x' } })).toBe(false);
  });
});

describe('the merge', () => {
  it('the stream owns what it streams while the read is live; the read owns spend and the ticket', () => {
    const read = session({ phase: 'ready', spend: { costUsd: 0.5, inputTokens: 1, outputTokens: 1, turns: 2 } });
    const stream = session({ phase: 'chatting', agentState: 'working', spend: { costUsd: 0, inputTokens: 0, outputTokens: 0, turns: 0 }, network: [net({})] });
    const m = mergeSessionViews(read, stream)!;
    expect(m.phase).toBe('chatting');
    expect(m.agentState).toBe('working');
    expect(m.network).toHaveLength(1);
    expect(m.spend.costUsd).toBe(0.5);
  });

  it('a closed read is the last word', () => {
    const m = mergeSessionViews(session({ phase: 'built', live: false, resumable: true }), session({ phase: 'building' }))!;
    expect(m).toMatchObject({ phase: 'built', live: false, resumable: true });
  });

  it('with no stream, the read', () => {
    const read = session();
    expect(mergeSessionViews(read, null)).toBe(read);
    expect(mergeSessionViews(null, null)).toBeNull();
  });
});

describe('the words and the buttons', () => {
  it('steps follow the phase', () => {
    const cur = (p: StoryBuildSession['phase']) => sessionSteps({ phase: p }).find((s) => s.state === 'current')?.word ?? null;
    expect(sessionSteps(null).every((s) => s.state === 'next')).toBe(true);
    expect(cur('booting')).toBe('Set up');
    expect(cur('chatting')).toBe('Talk');
    expect(cur('building')).toBe('Build');
    expect(cur('built')).toBe('Push');
    expect(sessionSteps({ phase: 'pushed' }).every((s) => s.state === 'done')).toBe(true);
  });

  it('a closed built session says the changes are kept', () => {
    expect(sessionStatusLine({ phase: 'built', live: false, resumable: true })).toContain('The changes are kept');
    expect(sessionStatusLine({ phase: 'built', live: true, resumable: false })).toContain('Review the changes');
  });

  it('offers Send, Start build and Stop by phase', () => {
    expect(sessionCanSend(session({ phase: 'ready' }))).toBe(true);
    expect(sessionCanSend(session({ phase: 'chatting' }))).toBe(false);
    expect(sessionCanSend(session({ phase: 'ready', live: false }))).toBe(false);
    expect(sessionCanSend(session({ phase: 'ready', agentState: 'stopped' }))).toBe(false);
    expect(sessionCanStartBuild(session({ phase: 'ready', mode: 'chat' }))).toBe(true);
    expect(sessionCanStartBuild(session({ phase: 'built', mode: 'build' }))).toBe(false);
    // Plan first: the build starts only from the plan panel's Approve, never from Start build.
    const planView = { latest: null, revisions: 0, decisions: {}, replies: [], unanswered: 0, approvedRevision: null, approvedAt: null, status: 'failed' as const, problem: 'x', withDocs: false, fillGaps: false };
    expect(sessionCanStartBuild(session({ phase: 'ready', mode: 'chat', plan: planView }))).toBe(false);
    expect(sessionTurnRunning(session({ phase: 'building' }))).toBe(true);
    expect(sessionTurnRunning(session({ phase: 'building', live: false }))).toBe(false);
    expect(sessionCanDiscard({ phase: 'built' })).toBe(true);
    expect(sessionCanDiscard({ phase: 'discarded' })).toBe(false);
  });

  it('a row of the old flow, or a failed session, shows the start state', () => {
    expect(sessionClosedForGood({ status: 'plan_ready', session: null })).toBe(false);
    expect(sessionClosedForGood({ status: 'failed', session: null })).toBe(true);
    expect(sessionClosedForGood({ status: 'ready', session: { phase: 'built' } })).toBe(false);
    expect(sessionClosedForGood({ status: 'failed', session: { phase: 'failed' } })).toBe(true);
  });

  it('boot progress counts skipped as done', () => {
    const p = bootProgress([
      { key: 'runtime', label: 'a', state: 'done', detail: null },
      { key: 'services', label: 'b', state: 'skipped', detail: null },
      { key: 'agent', label: 'c', state: 'running', detail: null },
    ]);
    expect(p).toMatchObject({ done: 2, total: 3, failed: null });
    expect(p.current?.key).toBe('agent');
  });

  it('puts blocked hosts first and names the port only when unusual', () => {
    const rows = networkRows([net({ key: 'a', host: 'a.com', count: 9 }), net({ key: 'b', host: 'b.com', allowed: false }), net({ key: 'c', host: 'c.com', count: 20 })]);
    expect(rows.map((r) => r.host)).toEqual(['b.com', 'c.com', 'a.com']);
    expect(networkAllowRule({ host: 'x.io', port: 443 })).toBe('x.io');
    expect(networkAllowRule({ host: 'x.io', port: 5432 })).toBe('x.io:5432');
    expect(shortBytes(812)).toBe('812 B');
    expect(shortBytes(4100)).toBe('4.1 kB');
    expect(shortBytes(12_000_000)).toBe('12 MB');
  });
});

describe('Settings → Sandbox form', () => {
  const saved: SandboxWorkspaceSettings = {
    workspaceId: 3,
    memoryProjects: null,
    userClaudeMd: true,
    userSkills: false,
    globalProxyEnv: false,
    resources: { cpus: null, memoryGb: 12, diskGb: null },
    services: [{ repo: 'FINCO/ledger-metric-backend', file: 'compose.yml', egress: [] }],
    alwaysAllowedHosts: ['registry.example.com'],
    fixAllRepos: true,
  };

  it('holds back a resource that is not a whole number in range (settings save as you go)', () => {
    const d = sandboxDraftOf(saved);
    expect(sandboxDraftProblem(d)).toBeNull();
    expect(sandboxDraftProblem({ ...d, cpus: '' })).toBeNull();
    expect(sandboxDraftProblem({ ...d, cpus: '2.5' })).toBe('CPUs must be a whole number from 1 to 64.');
    expect(sandboxDraftProblem({ ...d, memoryGb: '1' })).toBe('Memory must be a whole number from 2 to 256.');
    expect(sandboxDraftProblem({ ...d, diskGb: 'lots' })).toMatch(/^Disk /);
  });

  it('sends the WHOLE setting (the PUT replaces it)', () => {
    const d = { ...sandboxDraftOf(saved), cpus: '6' };
    expect(sandboxBodyOf(d)).toEqual({
      memoryProjects: null,
      userClaudeMd: true,
      userSkills: false,
      globalProxyEnv: false,
      resources: { cpus: 6, memoryGb: 12, diskGb: null },
      services: [{ repo: 'FINCO/ledger-metric-backend', file: 'compose.yml', egress: [] }],
      fixAllRepos: true,
    });
    // The removed settings are never sent.
    expect(Object.keys(sandboxBodyOf(d))).not.toContain('localFolder');
    expect(Object.keys(sandboxBodyOf(d))).not.toContain('startDir');
  });

  it('adds the picked compose files once each, up to the cap', () => {
    const now = saved.services;
    const picks = [
      { repo: 'FINCO/ledger-metric-backend', file: 'compose.yml' },
      { repo: 'FINCO/ledger-metric-backend', file: 'docker/compose.dev.yml' },
      { repo: 'FINCO/ledger-metric-journey-tests', file: 'compose.yml' },
    ];
    expect(addComposePicks(now, picks, 10).map((s) => `${s.repo}:${s.file}`)).toEqual([
      'FINCO/ledger-metric-backend:compose.yml',
      'FINCO/ledger-metric-backend:docker/compose.dev.yml',
      'FINCO/ledger-metric-journey-tests:compose.yml',
    ]);
    expect(addComposePicks(now, picks, 2)).toHaveLength(2);
  });

  it('is dirty only when the body changes', () => {
    expect(sandboxDraftDirty(sandboxDraftOf(saved), saved)).toBe(false);
    expect(sandboxDraftDirty({ ...sandboxDraftOf(saved), memoryGb: '12' }, saved)).toBe(false);
    expect(sandboxDraftDirty({ ...sandboxDraftOf(saved), userSkills: true }, saved)).toBe(true);
    expect(sandboxDraftDirty({ ...sandboxDraftOf(saved), fixAllRepos: false }, saved)).toBe(true);
  });

  it('"AI Fix reads every repository": the saved value, sent with the whole setting; an older server without it reads as on', () => {
    expect(sandboxBodyOf({ ...sandboxDraftOf(saved), fixAllRepos: false }).fixAllRepos).toBe(false);
    expect(sandboxDraftOf({ ...saved, fixAllRepos: false }).fixAllRepos).toBe(false);
    const { fixAllRepos: _gone, ...older } = saved;
    void _gone;
    expect(sandboxDraftOf(older as SandboxWorkspaceSettings).fixAllRepos).toBe(true);
  });

  it('turns the default ticks into an explicit list on the first change', () => {
    const found: SandboxMemoryProject[] = [
      { dir: '/p/a', key: '-p-a', memoryCount: 3, ticked: true },
      { dir: '/p/b', key: '-p-b', memoryCount: 1, ticked: true },
      { dir: '/p/c', key: '-p-c', memoryCount: 0, ticked: false },
    ];
    const ticks = sandboxMemoryTicks(found, null);
    expect(ticks.map((t) => t.ticked)).toEqual([true, true, false]);
    expect(ticks[1]!.toggle(false)).toEqual(['/p/a']);
    expect(ticks[2]!.toggle(true)).toEqual(['/p/a', '/p/b', '/p/c']);
    expect(sandboxMemoryTicks(found, ['/p/c']).map((t) => t.ticked)).toEqual([false, false, true]);
  });
});

describe('the plan block while it streams', () => {
  it('hides an opened ```limn-plan block behind one line, and leaves other text alone', () => {
    expect(visiblePartialText('I read the code.\n\n```limn-plan\n{"schema":"limn.plan/1",')).toBe('I read the code.\n\nWriting the plan…');
    expect(visiblePartialText('```limn-plan\n{')).toBe('Writing the plan…');
    expect(visiblePartialText('Some `code` and ```ts\nx\n```')).toBe('Some `code` and ```ts\nx\n```');
  });
});
