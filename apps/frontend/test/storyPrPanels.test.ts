// THE STORY VIEW'S PULL REQUESTS AS PANELS (docs/FRONTEND.md § The story view → Pull requests, 2026-12-16).
//
// Pins:
//   1. THE ORDER (`orderStoryPrs`): grouped by repository; merged first, oldest merge first; then open,
//      oldest opened first; a repository's group sits where its first row falls.
//   2. Each row is a panel: a chevron on its LEFT opens the PR's contribution card (`PrCardBody`); a PR
//      with no card has no chevron; the old "What each PR adds" list under the rows is gone.
//   3. The story view keeps room at its bottom.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/storyPrPanels.test.ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TicketMergedPr, TimelinePr } from '@pierre-review/shared';
import { orderStoryPrs } from '../src/components/Ticket/StoryPrList.js';

const src = (rel: string): string => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

const openPr = (id: number, repoId: number, number: number, openedAt: string): TimelinePr =>
  ({ id, repoId, number, openedAt, title: `Open ${number}` }) as unknown as TimelinePr;
const mergedPr = (prId: number, repoId: number, repoFullName: string, number: number, mergedAt: string): TicketMergedPr => ({
  prId,
  repoId,
  repoFullName,
  number,
  title: `Merged ${number}`,
  authorLogin: null,
  authorDisplayName: null,
  authorAvatarUrl: null,
  mergedAt,
});

const NAMES = new Map([
  [1, 'acme/web'],
  [2, 'acme/payments'],
]);

describe('orderStoryPrs', () => {
  it('groups by repository, merged first in merge order, then open in opening order', () => {
    const groups = orderStoryPrs(
      [openPr(10, 1, 1196, '2026-12-10T09:00:00Z'), openPr(11, 2, 640, '2026-12-01T09:00:00Z'), openPr(12, 1, 1190, '2026-12-02T09:00:00Z')],
      [
        mergedPr(20, 2, 'acme/payments', 612, '2026-12-05T09:00:00Z'),
        mergedPr(21, 2, 'acme/payments', 600, '2026-11-20T09:00:00Z'),
      ],
      NAMES,
    );
    // payments holds the oldest merge, so its group comes first.
    expect(groups.map((g) => g.repo)).toEqual(['acme/payments', 'acme/web']);
    expect(groups[0]!.rows.map((r) => `${r.kind}:${r.pr.number}`)).toEqual(['merged:600', 'merged:612', 'open:640']);
    expect(groups[1]!.rows.map((r) => `${r.kind}:${r.pr.number}`)).toEqual(['open:1190', 'open:1196']);
  });

  it('puts a repository with only open PRs after one with a merge, whatever the dates', () => {
    const groups = orderStoryPrs(
      [openPr(10, 1, 5, '2020-01-01T00:00:00Z')],
      [mergedPr(20, 2, 'acme/payments', 7, '2026-12-05T09:00:00Z')],
      NAMES,
    );
    expect(groups.map((g) => g.repo)).toEqual(['acme/payments', 'acme/web']);
  });

  it('is empty with no PRs', () => {
    expect(orderStoryPrs([], [], NAMES)).toEqual([]);
  });
});

describe('the rows are panels', () => {
  const list = src('components/Ticket/StoryPrList.tsx');

  it('opens the contribution card from a chevron on the row’s left', () => {
    expect(list).toMatch(/aria-expanded=\{open\}/);
    expect(list).toMatch(/<ChevronIcon dir=\{open \? 'down' : 'right'\}/);
    expect(list).toMatch(/<PrCardBody card=\{card\} \/>/);
    // The chevron comes before the row's content.
    expect(list.indexOf('data-testid="story-pr-toggle"')).toBeLessThan(list.indexOf('{children}'));
  });

  it('has no separate "What each PR adds" list any more', () => {
    expect(list).not.toMatch(/after\?: ReactNode/);
    expect(src('components/Ticket/StoryViewBody.tsx')).not.toMatch(/MemberCards/);
    expect(src('components/TicketReviewParts.tsx')).not.toMatch(/export function MemberCards|export function PrCardDisclosure/);
  });

  it('keeps room at the bottom of the story view', () => {
    expect(src('components/Ticket/StoryViewBody.tsx')).toMatch(/data-testid="story-view-body"[\s\S]{0,300}className="space-y-4 pb-12"/);
  });
});
