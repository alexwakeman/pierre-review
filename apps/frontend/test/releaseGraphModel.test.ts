// This Sprint → Releases, "Do these first" and the card badge: the pure display half (components/Sprint/releaseGraphModel.ts)
// over REAL results of the shared folds (`foldReleaseCheck` → `releaseGraph`). docs/RELEASES.md § Releases tab.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/releaseGraphModel.test.ts
import { describe, expect, it } from 'vitest';
import {
  foldReleaseCheck,
  releaseGraph,
  trackerTicketIdent,
  type ReleaseCheckInput,
  type ReleaseCheckOpenPrInput,
  type ReleaseCheckPrInput,
  type ReleaseCheckRepoInput,
  type ReleaseCheckResult,
  type ReleaseCheckTicketInput,
  type TicketLinkBlocker,
} from '@pierre-review/shared';
import {
  PLAN_CARDS_SHOWN,
  identForKey,
  newTagWords,
  planWindow,
  releaseSteps,
  ticketGraphBadges,
  unlocksWords,
  workChip,
} from '../src/components/Sprint/releaseGraphModel.js';
import { ticketList } from '../src/components/Sprint/releaseTicketsModel.js';

const SETTINGS = { releaseSuffix: '-rc', hotfixSuffix: '-hotfix' };
const day = (d: number) => new Date(Date.UTC(2026, 10, d, 12));
const sha = (c: string) => c.padEnd(40, '0');

function repo(repoId: number, name: string, specs: Array<{ name: string; d: number; prs: number[] }>): ReleaseCheckRepoInput {
  const tags = specs.map((s) => ({ name: s.name, sha: sha(s.name), committedAt: day(s.d), taggedAt: null, onDefaultBranch: true, moved: false }));
  const ranges = specs.map((s, i) => ({
    tagName: s.name,
    sha: sha(s.name),
    baseTagName: i > 0 ? specs[i - 1]!.name : null,
    baseSha: i > 0 ? sha(specs[i - 1]!.name) : null,
    prIds: s.prs,
    unresolvedPrNumbers: [],
    unmatchedCommits: 0,
  }));
  return { repoId, fullName: `acme/${name}`, name, writable: true, tags, ranges };
}
const pr = (id: number, repoId: number, tickets: string[]): ReleaseCheckPrInput => ({
  id, repoId, number: id, title: `change ${id}`, url: `https://github.com/acme/r/pull/${id}`, isBot: false, mergedAt: day(1), ticketIdents: tickets,
});
const openPr = (number: number, repoId: number, repoName: string, tickets: string[], prId: number | null = 900 + number): ReleaseCheckOpenPrInput => ({
  repoId, repoName, number, url: `https://github.com/acme/${repoName}/pull/${number}`, prId, ticketIdents: tickets,
});
const done = (key: string, extra: Partial<ReleaseCheckTicketInput> = {}): ReleaseCheckTicketInput => ({
  ident: key, key, title: `${key} title`, url: null, statusName: 'Done', done: true, readState: 'ok', ...extra,
});
const wip = (key: string, extra: Partial<ReleaseCheckTicketInput> = {}): ReleaseCheckTicketInput => done(key, { statusName: 'In Progress', done: false, ...extra });
const link = (key: string): TicketLinkBlocker => ({
  key, title: `${key} title`, status: 'In Progress', category: 'indeterminate', relation: 'is blocked by', url: `https://acme.atlassian.net/browse/${key}`,
});
const run = (parts: Partial<ReleaseCheckInput>): ReleaseCheckResult => foldReleaseCheck({ settings: SETTINGS, repos: [], prs: [], tickets: [], ...parts });
const names = new Map([[1, 'acme/api'], [2, 'acme/web']]);

// api: v1 (T1 ✓) · v2 (T2 in progress) · v3 (T3 ✓) · v4 (T4 in progress) · v5 (T5 ✓, open PR #50).
const fiveTags = () => repo(1, 'api', [
  { name: 'v1', d: 1, prs: [1] },
  { name: 'v2', d: 2, prs: [2] },
  { name: 'v3', d: 3, prs: [3] },
  { name: 'v4', d: 4, prs: [4] },
  { name: 'v5', d: 5, prs: [5] },
]);
const fivePrs = () => [pr(1, 1, ['T1']), pr(2, 1, ['T2']), pr(3, 1, ['T3']), pr(4, 1, ['T4']), pr(5, 1, ['T5'])];
const fiveTickets = (over: Partial<Record<string, Partial<ReleaseCheckTicketInput>>> = {}) => [
  done('T1', over.T1), wip('T2', { assigneeName: 'Robin Lee', ...over.T2 }), done('T3', over.T3), wip('T4', over.T4), done('T5', over.T5),
];

// The steps walk THE TICKET LIST the reader sees (`ticketList`), upwards from the ★.
const stepsOf = (check: ReleaseCheckResult) => releaseSteps(ticketList(check), releaseGraph(check), check, names);
const brief = (r: ReturnType<typeof stepsOf>) =>
  r.steps.map((c) => [c.step, c.best, c.work.map((w) => w.label), c.releases.map((t) => t.key), c.tags]);

describe('Do these first — read off the ticket list, upwards from the ★', () => {
  const check = run({ repos: [fiveTags()], prs: fivePrs(), openPrs: [openPr(50, 1, 'api', ['T5'])], tickets: fiveTickets() });
  const plan = stepsOf(check);

  it('the cards above the ★, nearest first; a card that adds no work is released by the step below it', () => {
    const list = ticketList(check);
    expect(list.tickets.map((c) => [c.ticket.key, c.isAnchor])).toEqual([['T5', false], ['T4', false], ['T3', false], ['T2', false], ['T1', true]]);
    expect(brief(plan)).toEqual([
      [1, true, ['T2'], ['T2', 'T3'], ['api v2', 'api v3']],
      [2, false, ['T4'], ['T4'], ['api v4']],
      [3, false, ['T5'], ['T5'], ['api v5']],
    ]);
    expect(plan.stoppedAt).toBeNull();
  });

  it('every ticket names its key, title and the tracker status; a Complete ticket with an open PR carries it', () => {
    const t2 = plan.steps[0]!.work[0]!;
    expect(t2).toMatchObject({ kind: 'story', ident: 'T2', key: 'T2', ticketTitle: 'T2 title', status: 'In Progress', prs: [] });
    expect(t2.title).toBe('T2 “T2 title” · In Progress · Robin Lee');
    expect(plan.steps[0]!.releases).toEqual([
      { ident: 'T2', key: 'T2', title: 'T2 title', status: 'In Progress' },
      { ident: 'T3', key: 'T3', title: 'T3 title', status: 'Done' },
    ]);
    const t5 = plan.steps[2]!.work[0]!;
    expect(t5).toMatchObject({ status: 'Done · PR open' });
    expect(t5.prs).toEqual([{ key: '1#50', label: 'api #50', prId: 950, repoId: 1, repoFullName: 'acme/api', number: 50, url: 'https://github.com/acme/api/pull/50' }]);
  });

  it(`shows ${PLAN_CARDS_SHOWN}, then all`, () => {
    const many = [...plan.steps, { ...plan.steps[0]!, step: 4, best: false }, { ...plan.steps[0]!, step: 5, best: false }];
    expect(planWindow(many, false)).toMatchObject({ hidden: 2 });
    expect(planWindow(many, false).shown.map((c) => c.step)).toEqual([1, 2, 3]);
    expect(planWindow(many, true)).toMatchObject({ hidden: 0 });
    expect(planWindow(plan.steps, false)).toMatchObject({ hidden: 0 });
  });

  it('nothing above the ★: no steps', () => {
    expect(stepsOf(run({ repos: [repo(1, 'api', [{ name: 'v1', d: 1, prs: [1] }])], prs: [pr(1, 1, ['T1'])], tickets: [done('T1')] }))).toEqual({ steps: [], stoppedAt: null });
  });

  it("the tracker's links count as work (a tracker-only ticket keeps its title and status); a loop is marked", () => {
    const linked = stepsOf(run({ repos: [fiveTags()], prs: fivePrs(), tickets: fiveTickets({ T2: { blockedBy: [link('X-9')] } }) }));
    const work = linked.steps[0]!.work;
    expect(work.map((w) => w.id)).toEqual(['t:T2', 'k:X-9']);
    expect(work[1]).toMatchObject({ kind: 'tracker', label: 'X-9', ticketTitle: 'X-9 title', status: 'In Progress', viaLink: true, url: 'https://acme.atlassian.net/browse/X-9' });

    const loop = stepsOf(run({ repos: [fiveTags()], prs: fivePrs(), tickets: fiveTickets({ T2: { blockedBy: [link('T4')] }, T4: { blockedBy: [link('T2')] } }) }));
    expect(loop.steps[0]!.work.map((w) => [w.label, w.inCycle])).toEqual([['T2', true], ['T4', true]]);
  });

  it('a ticket only a tracker link names opens in the tray when the check tells its tracker', () => {
    const root = 'https://acme.atlassian.net';
    const ident = trackerTicketIdent('jira', root, 'FIN-1');
    expect(identForKey({ tickets: [{ ident } as ReleaseCheckResult['tickets'][number]] }, 'FIN-9')).toBe(trackerTicketIdent('jira', root, 'FIN-9'));
    expect(identForKey({ tickets: [] }, 'FIN-9')).toBeNull();
  });

  it('work picked together across repositories is one step, in list order', () => {
    const check2 = run({
      repos: [
        repo(1, 'api', [{ name: 'v1.0.0', d: 1, prs: [1] }, { name: 'v1.1.0', d: 3, prs: [2] }]),
        repo(2, 'web', [{ name: 'w1.0.0', d: 1, prs: [21] }, { name: 'w1.1.0', d: 4, prs: [22] }]),
      ],
      prs: [pr(1, 1, ['T1']), pr(2, 1, ['T2']), pr(21, 2, ['W1']), pr(22, 2, ['T2', 'W9'])],
      tickets: [done('T1'), done('T2'), done('W1'), wip('W9')],
    });
    const r = stepsOf(check2);
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0]!.work.map((w) => w.label)).toEqual(['W9']);
    expect(r.steps[0]!.releases.map((t) => t.key).sort()).toEqual(['T2', 'W9']);
  });

  it('unknown is never zero: a card still being read ends the steps', () => {
    const r = stepsOf(run({ repos: [fiveTags()], prs: fivePrs(), tickets: fiveTickets({ T4: { readState: 'not_read', done: false, statusName: null } }) }));
    expect(brief(r)).toEqual([[1, true, ['T2'], ['T2', 'T3'], ['api v2', 'api v3']]]);
    expect(r.stoppedAt).toMatchObject({ key: 'T4' });
  });
});

describe('the ticket list badge', () => {
  it('"Unlocks …" when finishing it alone releases something, else "Holds back …"; only work items', () => {
    const g = releaseGraph(run({ repos: [fiveTags()], prs: fivePrs(), tickets: fiveTickets() }));
    const b = ticketGraphBadges(g);
    expect(b.get('T2')).toEqual({ tone: 'unlocks', text: 'Unlocks api v3' });
    expect(b.get('T4')).toEqual({ tone: 'holds', text: 'Holds back api v5' }); // no open PR here: v4 and v5 are one stop
    expect(b.has('T1')).toBe(false);
    expect(b.has('T3')).toBe(false);
  });
});

describe('words', () => {
  it('joins points; nothing is no words', () => {
    expect(unlocksWords([{ repoId: 1, repoName: 'api', tagName: '0.330.0' }, { repoId: 2, repoName: 'web', tagName: 'w1.1.0' }])).toBe('Unlocks api 0.330.0 · web w1.1.0');
    expect(unlocksWords([])).toBeNull();
  });

  it('a new tag reads as the work it is', () => {
    expect(newTagWords({ repoName: 'web', number: 40 })).toBe('New version tag in web for #40');
    const chip = workChip({
      id: 'n:web#40', kind: 'new_tag', state: 'new_tag', key: null, ident: null, title: null, statusName: null, assigneeName: null, url: null,
      openPrs: [], repoName: 'web', number: 40, waitsOn: [], inCycle: false, holds: [], unlocksAlone: [],
    });
    expect(chip).toMatchObject({ kind: 'tag', label: 'New version tag in web for #40' });
  });
});
