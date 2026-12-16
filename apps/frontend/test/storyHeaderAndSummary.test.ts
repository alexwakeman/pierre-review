// THE STORY VIEW'S HEADER, SUMMARY AND MISSING ITEMS (2026-10-28, FIN-1086). Pins:
//   1. The summary shows ONLY its leading prose (shared `storySummaryProse`) — an older stored summary
//      (one sentence, then a bullet per criterion, clipped mid-word) reads as that sentence.
//   2. A criterion's own leading ref is dropped ("AC1 AC1: …" never again).
//   3. Why a stale ticket waits, and why a design was not redrawn, in a few words.
//   4. The header is ONE component (`StoryHeader`); the check's currency is said ONCE, in the state line
//      (`StoryStateLine`); the missing items are headed in plain words and their M-codes are never drawn.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyHeaderAndSummary.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORY_MISSING_HEADING, criterionTextOnly, storySummaryProse } from '@pierre-review/shared';
import type { TicketAutoCheckReason } from '@pierre-review/shared';
import { prLabelOf, shortDuration, ticketAutoCheckWords, ticketCurrency } from '../src/lib/ticketReview.js';
import { autoSkippedLine } from '../src/lib/sequenceDiagrams.js';

const src = (rel: string): string => readFileSync(join(import.meta.dirname, '../src', rel), 'utf8');

describe('the summary', () => {
  it('an older stored summary reads as its leading prose only', () => {
    const stored = [
      'Together the two PRs add the service-template flag, project fixtures in the new shape, and drop-out page listings.',
      'Most of the page-rendering work and the two-job CI are not done.',
      '',
      '- AC1/AC8: "View baseline details" still matches by ref.',
      '- AC10: CI still runs one `npm test` job, not o…',
    ].join('\n');
    expect(storySummaryProse(stored)).toBe(
      'Together the two PRs add the service-template flag, project fixtures in the new shape, and drop-out page listings. Most of the page-rendering work and the two-job CI are not done.',
    );
  });

  it('cuts at a sentence end, never mid-word; a list alone is nothing', () => {
    const long = `${'One short sentence here. '.repeat(40)}trailing`;
    const out = storySummaryProse(long)!;
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.endsWith('here.')).toBe(true);
    expect(storySummaryProse('- only\n- bullets')).toBeNull();
    expect(storySummaryProse('# Heading\ntext')).toBeNull();
    expect(storySummaryProse(null)).toBeNull();
  });

  it("drops a criterion's own leading ref", () => {
    expect(criterionTextOnly('AC1: "View baseline details" links to the parent', 'AC1')).toBe('"View baseline details" links to the parent');
    // Never re-cased.
    expect(criterionTextOnly('AC3: baseline pages render', 'AC3')).toBe('baseline pages render');
    expect(criterionTextOnly('AC10: npm test runs as two jobs', 'AC10')).toBe('npm test runs as two jobs');
    // A combined ref, or one that is not the row's own, is the model's numbering: kept.
    expect(criterionTextOnly('AC1/AC8 - links work', 'AC1')).toBe('AC1/AC8 - links work');
    expect(criterionTextOnly('AC5: export works', 'AC4')).toBe('AC5: export works');
    expect(criterionTextOnly('npmTest runs', 'AC4')).toBe('npmTest runs');
    expect(criterionTextOnly('AC2:', 'AC2')).toBe('AC2:');
    expect(criterionTextOnly('AC2: x', null)).toBe('AC2: x');
    // A bare space before a capital or a quote (the model left out the colon): dropped too.
    expect(criterionTextOnly('AC1 Retained area page shows the input', 'AC1')).toBe('Retained area page shows the input');
    expect(criterionTextOnly('AC2 "View" links work', 'AC2')).toBe('"View" links work');
    // …but prose that only STARTS with the ref stays.
    expect(criterionTextOnly('AC1 and AC2 both hold', 'AC1')).toBe('AC1 and AC2 both hold');
  });
});

describe('why it waits', () => {
  it('the automatic story check says when it starts, in one line', () => {
    const now = Date.parse('2026-11-09T16:00:00Z');
    const labelOf = (id: number): string | null => (id === 615 ? 'backend#615' : null);
    const waiting = ticketAutoCheckWords(
      {
        status: 'waiting',
        reason: 'settling',
        startsAt: '2026-11-09T16:01:40Z',
        lastChange: { prId: 615, kind: 'pushed', at: '2026-11-09T15:59:40Z' },
      },
      labelOf,
      now,
    );
    expect(waiting?.label).toBe('Story check starts in 1m 40s — waiting 2 quiet minutes after the last push to backend#615');
    const joined = ticketAutoCheckWords(
      { status: 'waiting', reason: 'settling', startsAt: '2026-11-09T16:00:30Z', lastChange: { prId: 9, kind: 'joined', at: 'x' } },
      labelOf,
      now,
    );
    expect(joined?.label).toBe('Story check starts in 30s — waiting 2 quiet minutes after a PR joined the ticket');
    expect(ticketAutoCheckWords({ status: 'due', reason: null, startsAt: null, lastChange: null }, labelOf, now)?.label).toBe(
      'Story check starts within a minute',
    );
  });

  it('…or why it will not', () => {
    const now = Date.parse('2026-11-09T16:00:00Z');
    const w = (status: 'held' | 'off', reason: TicketAutoCheckReason) =>
      ticketAutoCheckWords({ status, reason, startsAt: null, lastChange: null }, () => null, now)?.label;
    expect(w('held', 'over_budget')).toBe('No automatic story check — the AI spend limit is reached');
    expect(w('off', 'auto_off')).toBe('No automatic story check — auto review is off in this workspace');
    expect(w('off', 'already_tried')).toBe('No automatic story check — the last one failed on these PRs');
    expect(w('off', 'all_met')).toBe('No automatic story check — the last one found every criterion met');
    expect(ticketAutoCheckWords({ status: 'up_to_date', reason: null, startsAt: null, lastChange: null }, () => null, now)).toBeNull();
    expect(ticketAutoCheckWords({ status: 'running', reason: null, startsAt: null, lastChange: null }, () => null, now)).toBeNull();
    expect(ticketAutoCheckWords(undefined, () => null, now)).toBeNull();
  });

  it("names the teammate whose Ensemble holds the story check (its own ensemble/story-check line)", () => {
    const now = Date.parse('2026-11-23T10:00:00Z');
    const held = (kind: 'reviewing' | 'reviewed') =>
      ticketAutoCheckWords(
        { status: 'held', reason: 'teammate', startsAt: null, lastChange: null, teammate: { kind, login: 'robin' } },
        () => null,
        now,
      )?.label;
    expect(held('reviewing')).toBe('No automatic story check — @robin is checking the story now');
    expect(held('reviewed')).toBe('No automatic story check — @robin checked the story at these commits');
    // No teammate named: no line, never an empty name or another reason's words.
    expect(ticketAutoCheckWords({ status: 'held', reason: 'teammate', startsAt: null, lastChange: null }, () => null, now)).toBeNull();
  });

  it('a short countdown', () => {
    expect(shortDuration(100_000)).toBe('1m 40s');
    expect(shortDuration(45_000)).toBe('45s');
    expect(shortDuration(120_000)).toBe('2m');
    expect(shortDuration(-5)).toBe('0s');
  });

  it('a design a review did not draw says why', () => {
    expect(autoSkippedLine({ autoSkipped: 'redraw_limit', diagram: {} as never })).toBe('Not redrawn: it was already redrawn today.');
    expect(autoSkippedLine({ autoSkipped: null, diagram: null })).toBeNull();
  });
});

describe('the story view wiring', () => {
  it('the header is one row of facts and the title; the currency is said once, in the state line', () => {
    const header = src('components/Ticket/StoryHeader.tsx');
    expect(header).toContain('data-testid="story-header"');
    expect(header).toContain('<TicketStatusChip');
    expect(header).toContain('<TicketAssigneePicker');
    const line = src('components/Ticket/StoryStateLine.tsx');
    // 2026-12-15: no "changed since" label and no check sentence on the state line (the work summary heads
    // the view); the automatic check says its words ONLY behind its ⓘ.
    expect(line).not.toContain('ticketCurrency(');
    expect(line).not.toContain('story-state-sentence');
    expect(line).toContain('splitAutoCheckWords(');
    expect(line).toContain('<InfoButton title="The automatic story check">');
    const body = src('components/Ticket/StoryViewBody.tsx');
    expect(body).toContain('data-testid="story-work-summary"');
    expect(body).toMatch(/storyQ\.data\?\.workSummary \|\| storyQ\.data\?\.brief\?\.summary/);
    expect(src('components/Ticket/StoryViewBody.tsx')).not.toContain('<CurrencyPill');
  });

  it('one changed PR is named in the currency line', () => {
    const labelOf = prLabelOf([
      { prId: 1, repo: 'acme/api', number: 88 },
      { prId: 2, repo: 'acme/web', number: 412 },
      { prId: 3, repo: null, number: 5 },
    ]);
    const stale = { status: 'stale' as const, staleBecause: ['pr_pushed' as const], changedPrIds: [1], memberCount: 3 };
    expect(ticketCurrency(stale, labelOf)?.label).toBe('api#88 pushed since');
    expect(ticketCurrency({ ...stale, changedPrIds: [3] }, labelOf)?.label).toBe('PR pushed since');
  });

  it('no missing items anywhere: every ask is a criterion, so no "Also asked for" section', () => {
    for (const f of ['components/TicketReviewParts.tsx', 'components/Ticket/StoryLedger.tsx', 'components/Ticket/StoryViewBody.tsx', 'components/TicketCoverage.tsx']) {
      const s = src(f);
      expect(s, f).not.toMatch(/STORY_MISSING_HEADING|MissingList|MissingRow|AlsoAskedFor|story-also-asked|data-story-section="missing"/);
    }
    // The heading stays only for the PR comment that posts an older run's item (backend post-item.ts).
    expect(STORY_MISSING_HEADING).toBe('Asked for outside the criteria');
  });
});
