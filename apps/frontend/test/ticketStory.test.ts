// THE TICKET'S OWN STORY — the pure half (lib/ticketStory.ts) and its wiring.
//
//   1. ONE STORY SECTION: an older PR review's story shows only where no ticket review covers it.
//   2. SOURCE: the stored Jira row when Limn can read it, else the first stored ticket with text.
//   3. THE MODAL'S FACTS: the stored row's, else the card's.
//   4. WIRING: click-gated reads, the modal on Open PRs, no "Pull KEY" for a listed ticket.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/ticketStory.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudeReviewTicket, ClaudeReviewTicketEntry, TicketRef } from '@pierre-review/shared';
import {
  jiraRefFor,
  legacyOnlyEntries,
  storySourceOf,
  storyUrlOf,
} from '../src/lib/ticketStory.js';

const ticket = (over: Partial<ClaudeReviewTicket> = {}): ClaudeReviewTicket => ({
  title: null,
  description: null,
  acceptanceCriteria: null,
  ...over,
});
const entry = (index: number, t: Partial<ClaudeReviewTicket>): ClaudeReviewTicketEntry => ({
  index,
  ref: `T${index + 1}`,
  ticket: ticket(t),
  assessment: null,
});

describe('legacyOnlyEntries', () => {
  const legacy = [
    entry(0, { key: 'fin-1040', title: 'Engine' }),
    entry(1, { title: '  Pasted   story ' }),
    entry(2, { key: 'FIN-7', title: 'Other' }),
    entry(3, { title: null }),
  ];

  it('drops a story whose key or (keyless) title a ticket review already covers', () => {
    const known = [
      { ticketKey: 'FIN-1040', ticketTitle: 'Engine' },
      { ticketKey: null, ticketTitle: null, review: { ticket: { key: null, title: 'pasted story' } } },
    ];
    expect(legacyOnlyEntries(legacy, known).map((e) => e.index)).toEqual([2, 3]);
  });

  it('keeps every story while nothing is known', () => {
    expect(legacyOnlyEntries(legacy, [])).toHaveLength(4);
  });

  it('a keyed story never matches by title alone', () => {
    expect(legacyOnlyEntries([entry(0, { key: 'A-1', title: 'Same' })], [{ ticketKey: 'B-2', ticketTitle: 'Same' }])).toHaveLength(1);
  });
});

describe('storySourceOf', () => {
  const ref = (over: Partial<TicketRef> = {}): TicketRef => ({
    key: 'FIN-1',
    url: 'https://x.atlassian.net/browse/FIN-1',
    provider: 'jira',
    ...over,
  });

  it('reads the stored Jira row only when Ensemble can read it', () => {
    expect(storySourceOf(ref({ canFetchDetails: true }), [])).toMatchObject({ kind: 'jira' });
    expect(storySourceOf(ref(), [])).toEqual({ kind: 'none' });
  });

  it('else the first stored ticket that has text', () => {
    const empty = ticket({ title: '  ' });
    const snap = ticket({ acceptanceCriteria: '- it works' });
    expect(storySourceOf(null, [null, empty, snap])).toEqual({ kind: 'stored', ticket: snap });
  });

  it('finds the detected tracker link by key, case-insensitive (Linear included since phase 3)', () => {
    const tickets: TicketRef[] = [ref({ key: 'LIN-1', provider: 'linear' }), ref()];
    expect(jiraRefFor(tickets, ' fin-1 ')?.key).toBe('FIN-1');
    expect(jiraRefFor(tickets, 'LIN-1')?.provider).toBe('linear');
    expect(jiraRefFor(tickets, 'NOPE-1')).toBeNull();
    expect(jiraRefFor(tickets, null)).toBeNull();
    expect(storyUrlOf(null, [ticket(), ticket({ url: 'https://j/browse/A-1' })])).toBe('https://j/browse/A-1');
  });
});

describe('the wiring', () => {
  const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

  it('the stored row is read only in the story view; a card key opens the story tab, no modal', () => {
    const story = src('components/TicketStory.tsx');
    expect(story).toMatch(/useStoredJiraTicket\(prId, jiraRef\.key, true\)/);
    // Its one mount is the story view's "As written in …" (never a board or a card).
    expect(story).toMatch(/export function StoryAsWritten/);
    expect(story).not.toMatch(/export function StoryDisclosure/);
    expect(src('components/Ticket/StoryViewBody.tsx')).toMatch(/<StoryAsWritten\s/);
    expect(story).not.toMatch(/TicketStoryModal/);
    const cards = src('components/Activity/OpenPrsCards.tsx');
    expect(cards).toMatch(/openStory\(\{ ident: ticket\.ident/);
    expect(cards).not.toMatch(/TicketStoryModal|useStoredJiraTicket|api\.jiraTicket/);
  });

  it('a field change re-reads the ticket reviews so the block can say the story changed', () => {
    const hook = src('hooks/useJiraTicket.ts');
    expect(hook).toMatch(/invalidateQueries\(\{ queryKey: \['ticket-reviews'\] \}\)/);
    expect(hook).toMatch(/TICKET_REVIEW_STATES_KEY/);
  });

  it('a story is added by ticket link or key only: no typed-story form, no "Input manually"', () => {
    const cov = src('components/TicketCoverage.tsx');
    expect(cov).toMatch(/<TicketPasteBox key=\{pr\.id\} prId=\{pr\.id\} \/>/);
    expect(cov).not.toMatch(/ClaudeReviewTicketPanel|storyDrafts|useStartStoryCheck/);
    expect(src('components/TicketPasteBox.tsx')).not.toMatch(/Input manually|onInputManually/);
  });
});
