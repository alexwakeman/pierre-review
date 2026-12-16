// THE STORY VIEW (docs/FRONTEND.md § The story view) — the ticket tab drawn Open PRs style.
//
// Pins:
//   1. THE SUMMARY FOLD (`storySummaryOf`): the ticket review leads when one exists; else the
//      CURRENT brief; else "reading" while the brief pass will still read it; else nothing.
//   2. The ticket as written for a ticket with no PR (`storyFallbackTicket`), and the design offer.
//   3. The header ticket (`storyViewTicket`): the sprint row leads for a sprint ticket, the PR row
//      otherwise, gaps filled from the other, then the tab's own meta.
//   4. The tab's words: "KEY · Ticket", "KEY: ticket and pull requests", "Close ticket tab".
//   5. NOTHING imports what was removed: the sprint drawer, "Check against code", the old Story check
//      panel, the PR-sections fold, and the old story path through the Open PRs stack (2026-12).
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyView.test.ts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SprintBrief, TicketPrsTicket, TicketStoryResponse, TicketStoryTicket } from '@pierre-review/shared';
import { storyDesignOffered, storyFallbackTicket, storySummaryOf, storyViewTicket } from '../src/lib/ticketStory.js';
import { storyTabLabels } from '../src/lib/ticketTab.js';

const IDENT = 'jira:https://acme.atlassian.net#FIN-7';
const BRIEF: SprintBrief = {
  summary: 'Let people save a basket.',
  criteria: [{ n: 1, text: 'The basket survives a reload.' }],
  criteriaDerived: true,
  references: [],
  linkReasons: [],
  createdAt: '2026-10-01T00:00:00.000Z',
};
const story = (o: Partial<TicketStoryResponse> = {}): TicketStoryResponse => ({
  workspaceId: 1,
  ident: IDENT,
  found: true,
  ticket: null,
  briefState: 'current',
  brief: BRIEF,
  story: { description: 'As a shopper…', acceptanceCriteria: '' },
  workSummary: null,
  ...o,
});

describe('the Story section fold', () => {
  it('the ticket review leads whenever one exists', () => {
    expect(storySummaryOf({ latestRunId: 9 }, story())).toEqual({ kind: 'review', runId: 9 });
    expect(storySummaryOf({ latestRunId: 9 }, undefined)).toEqual({ kind: 'review', runId: 9 });
  });

  it('else the current brief; else "reading" while pending; else nothing', () => {
    expect(storySummaryOf(undefined, story())).toEqual({ kind: 'brief', brief: BRIEF });
    expect(storySummaryOf({ latestRunId: null }, story())).toEqual({ kind: 'brief', brief: BRIEF });
    expect(storySummaryOf(undefined, story({ briefState: 'pending', brief: null }))).toEqual({ kind: 'reading' });
    for (const s of [story({ briefState: 'off', brief: null }), story({ briefState: 'none', brief: null }), undefined]) {
      expect(storySummaryOf(undefined, s)).toEqual({ kind: 'none' });
    }
    // A brief that is not current is never shown, even if one rode along.
    expect(storySummaryOf(undefined, story({ briefState: 'pending' }))).toEqual({ kind: 'reading' });
  });

  it('the ticket as written comes from the sprint text when there is any', () => {
    expect(storyFallbackTicket(story(), 'FIN-7', 'https://x/FIN-7')).toMatchObject({
      key: 'FIN-7',
      url: 'https://x/FIN-7',
      description: 'As a shopper…',
      source: 'jira',
    });
    expect(storyFallbackTicket(story({ story: { description: ' ', acceptanceCriteria: '' } }), 'FIN-7', null)).toBeNull();
    expect(storyFallbackTicket(story({ story: null }), 'FIN-7', null)).toBeNull();
    expect(storyFallbackTicket(undefined, 'FIN-7', null)).toBeNull();
  });

  it('the design is offered only with agentic AI and at least one PR', () => {
    expect(storyDesignOffered(true, 1)).toBe(true);
    expect(storyDesignOffered(true, 0)).toBe(false);
    expect(storyDesignOffered(false, 3)).toBe(false);
  });
});

describe('the header ticket', () => {
  const prs: TicketPrsTicket = {
    key: 'FIN-7',
    title: 'Saved basket (PR row)',
    url: 'https://acme.atlassian.net/browse/FIN-7',
    provider: 'jira',
    status: { name: 'In Review', category: 'indeterminate' },
  };
  const sprint: TicketStoryTicket = {
    key: 'FIN-7',
    title: 'Saved basket (sprint row)',
    url: null,
    provider: 'jira',
    status: { name: 'PO Review', category: 'indeterminate' },
    issueType: 'Story',
    assignee: { name: 'Amy Pond', avatarUrl: null },
    epic: null,
    inSprint: true,
  };

  it('a sprint ticket leads with the sprint row, gaps from the PR row', () => {
    const t = storyViewTicket(IDENT, { key: 'FIN-7', title: null }, prs, sprint);
    expect(t).toMatchObject({
      ident: IDENT,
      key: 'FIN-7',
      title: 'Saved basket (sprint row)',
      url: 'https://acme.atlassian.net/browse/FIN-7',
      status: 'PO Review',
      statusCategory: 'indeterminate',
      issueType: 'Story',
      assignee: { name: 'Amy Pond' },
    });
  });

  it('a ticket out of the sprint leads with the PR row; nothing read → the tab’s own meta', () => {
    const t = storyViewTicket(IDENT, { key: 'FIN-7', title: null }, prs, { ...sprint, inSprint: false });
    expect(t.title).toBe('Saved basket (PR row)');
    expect(t.status).toBe('In Review');
    expect(storyViewTicket(IDENT, { key: 'FIN-7', title: 'From the link' }, null, null)).toEqual({
      ident: IDENT,
      key: 'FIN-7',
      title: 'From the link',
      url: null,
    });
  });

  it('the assignee is the lead row’s, null included; an older PR row without it falls back', () => {
    // Out of the sprint: the PR row leads, and its "nobody" is a fact, not a gap.
    const out = { ...sprint, inSprint: false };
    expect(storyViewTicket(IDENT, { key: 'FIN-7', title: null }, { ...prs, assignee: null }, out).assignee).toBeUndefined();
    expect(storyViewTicket(IDENT, { key: 'FIN-7', title: null }, { ...prs, assignee: { name: 'Rory', avatarUrl: null } }, out).assignee).toEqual({
      name: 'Rory',
      avatarUrl: null,
    });
    // A PR row from an older server (no field) → the sprint row's.
    expect(storyViewTicket(IDENT, { key: 'FIN-7', title: null }, prs, out).assignee?.name).toBe('Amy Pond');
    // A PR-only ticket shows its PR row's assignee.
    expect(storyViewTicket(IDENT, { key: 'FIN-7', title: null }, { ...prs, assignee: { name: 'Rory', avatarUrl: null } }, null).assignee?.name).toBe(
      'Rory',
    );
  });
});

describe('the story tab’s words', () => {
  it('names the story, not only its pull requests', () => {
    expect(storyTabLabels('FIN-7')).toEqual({ chip: 'FIN-7 · Ticket', title: 'FIN-7: ticket and pull requests', closeAria: 'Close ticket tab' });
    expect(storyTabLabels(null)).toEqual({ chip: 'Ticket', title: 'Ticket and pull requests', closeAria: 'Close ticket tab' });
  });
});

describe('what was removed stays removed', () => {
  const root = join(__dirname, '..', 'src');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) files.push(p);
    }
  };
  walk(root);

  it('no module imports the drawer, "Check against code", the old Story check panel or the PR-sections fold', () => {
    // Module names as an import would spell them (`useStackStoryCheck` is the surviving store, not the panel).
    const gone =
      /\/(SprintTicketDrawer|SprintAssessment|SprintCodeCheck|SprintCopyButton|StackStoryCheck|TicketPrsSections|SprintStoryDiagram)\.js'|\bdrawerReferenceGroups\b|lib\/copy\.js'|\buseOpenTicketTab\b|sprint-assess\/|\bsprintSetRepos\b|\bsprintAssess(ment)?\b|\buseSprintTicket\b/;
    const hits = files.filter((f) => gone.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1));
    expect(hits).toEqual([]);
  });

  it('the old story path through the Open PRs stack is gone (2026-12): StoryViewBody draws the story', () => {
    const gone = /\/(TicketStorySection|CriteriaMap)\.js'|\bStorySectionNav\b|\bInRail\b|\bstoryStack\b/;
    const hits = files.filter((f) => gone.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1));
    expect(hits).toEqual([]);
    const cards = readFileSync(join(root, 'components/Activity/OpenPrsCards.tsx'), 'utf8');
    expect(cards).not.toMatch(/\bstory\?: |StoryViewHeader|StoryRailCheck|StoryCurrencyLine/);
  });

  it('the force graph is gone: no module imports it, its model, its strip or its CSS', () => {
    const gone = /\/(SprintGraph|sprintGraphModel|SprintPathsStrip|SprintStoryStrip|sprintReferences)\.js'|sprint-canvas/;
    const hits = files.filter((f) => gone.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1));
    expect(hits).toEqual([]);
    expect(readFileSync(join(root, 'index.css'), 'utf8')).not.toMatch(/\.sprint-canvas/);
  });

  it('every sprint view draws ONE card, TicketCard, on the shared lane board', () => {
    const boards = readFileSync(join(root, 'components/Activity/SprintBoards.tsx'), 'utf8');
    expect(boards).toMatch(/<LaneBoard\b/);
    expect(boards.match(/<TicketCard\b/g)).toHaveLength(1);
    // The design grid routes its arrows through the board's shared pieces.
    const grid = readFileSync(join(root, 'components/DesignGrid.tsx'), 'utf8');
    expect(grid).toMatch(/useRoutedArrows\(/);
    expect(grid).toMatch(/<ArrowLayer\b/);
  });

  it('the story view is ONE body: header, state line, the Ticket / Design panels, the ledger and the chat', () => {
    const body = readFileSync(join(root, 'components/Ticket/StoryViewBody.tsx'), 'utf8');
    // The 2026-12 redesign: criteria first, one line per PR — no longer the Open PRs stack.
    expect(body).not.toMatch(/<OpenPrsCards\b/);
    for (const part of ['<StoryHeader', '<StoryStateLine', '<CriteriaLedger', '<StoryPrList', '<StoryDetailToggles', '<StoryTicketPanel', '<StoryTicketRail', '<StoryDesignPanel', '<StoryChat']) {
      expect(body).toContain(part);
    }
    // Every ask is a criterion: no "Also asked for" section.
    expect(body).not.toMatch(/AlsoAskedFor/);
    // TWO hosts — the story tab and This Sprint's tray — mount the ONE body, never a copy.
    const tab = readFileSync(join(root, 'components/Ticket/TicketTabView.tsx'), 'utf8');
    const tray = readFileSync(join(root, 'components/Sprint/SprintStoryTray.tsx'), 'utf8');
    for (const host of [tab, tray]) {
      expect(host).toMatch(/<StoryViewBody\b/);
      expect(host).not.toMatch(/<OpenPrsCards\b/);
    }
    // The tray's body reads nothing about the active tab (it would draw the wrong ticket).
    expect(body).not.toMatch(/activeTab/);
    // Every TAB opener goes through the one hook.
    const sprint = readFileSync(join(root, 'components/Activity/SprintView.tsx'), 'utf8');
    expect(sprint).toMatch(/useOpenStory\(\)/);
    expect(tray).toMatch(/useOpenStory\(\)/);
  });

  it('keeps what the audit restored: the actions anchor, one tree for both widths, the gate, "outside" on the row', () => {
    const body = readFileSync(join(root, 'components/Ticket/StoryViewBody.tsx'), 'utf8');
    // The e2e suites anchor the story's build entry on `story-actions`.
    expect(body).toContain('data-testid="story-actions"');
    // Crossing the two-column width must not remount the ledger, the side tab or the chat.
    expect(body).not.toMatch(/\{two \? \(\s*<div/);
    // The refs provider is always mounted (a new run loading must not remount the body).
    expect(body).not.toMatch(/if \(known == null\) return/);
    // Check / Re-check sits behind the ONE run gate.
    const state = readFileSync(join(root, 'components/Ticket/StoryStateLine.tsx'), 'utf8');
    expect(state).toMatch(/<AiRunGate kind="ticket_review"[^>]*>\s*<button/);
    // A criterion met only by code outside the ticket says so on the row, not behind the opener.
    const ledger = readFileSync(join(root, 'components/Ticket/StoryLedger.tsx'), 'utf8');
    const line = ledger.slice(ledger.indexOf('const line = ('), ledger.indexOf('return (', ledger.indexOf('const line = (')));
    expect(line).toContain('data-testid="criterion-outside"');
  });

  it('StoryPeek is gone: a card click opens the tray, never a popover copy of the story', () => {
    const card = readFileSync(join(root, 'components/TicketCard.tsx'), 'utf8');
    expect(card).not.toMatch(/StoryPeek|FloatingPortal/);
    expect(() => readFileSync(join(root, 'components/Activity/StoryPeek.tsx'), 'utf8')).toThrow();
  });

  it('the sprint board and the design grid draw ONE border key', () => {
    const boards = readFileSync(join(root, 'components/Activity/SprintBoards.tsx'), 'utf8');
    const grid = readFileSync(join(root, 'components/DesignGrid.tsx'), 'utf8');
    expect(boards).toMatch(/<BorderKey\b/);
    expect(grid).toMatch(/<BorderKey\b/);
    expect(boards).not.toMatch(/CardBorderKey/);
  });
});
