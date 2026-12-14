// THE "CONFIRMED BY HAND" FOLD (packages/shared criterion-confirmations.ts). Pinned: words tie it, never the
// ref; a reworded criterion drops it; proof wins (not shown, not counted); "Not met" / "Partly met" are said
// beside it (disputed, counted apart); only "Can't tell" offers it; the state line's words never merge into
// the check's count.
import { describe, expect, it } from 'vitest';
import {
  criterionConfirmationKey,
  criterionOffersHandConfirm,
  foldCriterionConfirmations,
  handConfirmedWords,
  type ClaudeTicketCriterionStatus,
  type CriterionConfirmation,
} from '@pierre-review/shared';

const conf = (id: number, text: string): CriterionConfirmation => ({
  id,
  workspaceId: 1,
  ident: 'jira:acme#LEDG-1',
  criterionKey: criterionConfirmationKey(text),
  ref: 'AC1',
  text,
  login: 'dana',
  confirmedAt: '2026-12-01T10:00:00.000Z',
  ticketReviewId: 7,
});
const c = (ref: string, text: string, status: ClaudeTicketCriterionStatus) => ({ ref, text, status });

describe('criterionConfirmationKey', () => {
  it('folds a leading ref, case, punctuation and spacing — never digits', () => {
    expect(criterionConfirmationKey('AC3: Page loads in  under 200 ms.')).toBe('page loads in under 200 ms');
    expect(criterionConfirmationKey('page loads in under 200 ms')).toBe('page loads in under 200 ms');
    expect(criterionConfirmationKey('Page loads in under 100 ms')).not.toBe(criterionConfirmationKey('Page loads in under 200 ms'));
  });
});

describe('foldCriterionConfirmations', () => {
  const stored = [conf(1, 'Page loads in under 200 ms'), conf(2, 'The logo matches the brand guide')];

  it('ties by words across a renumbering', () => {
    const f = foldCriterionConfirmations([c('AC5', 'AC5: page loads in under 200 ms', 'unclear')], stored);
    expect(f.byRef.get('AC5')).toMatchObject({ relation: 'confirmed', confirmation: { id: 1 } });
    expect(f.confirmed).toBe(1);
  });

  it('stops applying when the words change', () => {
    const f = foldCriterionConfirmations([c('AC1', 'Page loads in under 100 ms', 'unclear')], stored);
    expect(f.byRef.size).toBe(0);
    expect(f.confirmed + f.disputed).toBe(0);
  });

  it('proof wins: a met criterion keeps the row (to withdraw) but is not counted', () => {
    const f = foldCriterionConfirmations([c('AC1', 'Page loads in under 200 ms', 'met')], stored);
    expect(f.byRef.get('AC1')?.relation).toBe('proven');
    expect(f).toMatchObject({ confirmed: 0, disputed: 0 });
  });

  it('a not met / partly met check is said beside it, counted apart', () => {
    const f = foldCriterionConfirmations(
      [c('AC1', 'Page loads in under 200 ms', 'not_met'), c('AC2', 'The logo matches the brand guide', 'partly_met')],
      stored,
    );
    expect(f.byRef.get('AC1')?.relation).toBe('disputed');
    expect(f).toMatchObject({ confirmed: 0, disputed: 2 });
  });

  it('no criteria (an older or failed check) gives an empty fold, never a false "none"', () => {
    expect(foldCriterionConfirmations([], stored)).toMatchObject({ confirmed: 0, disputed: 0 });
    expect(handConfirmedWords({ confirmed: 0, disputed: 0 })).toBeNull();
  });
});

describe('the words and the offer', () => {
  it('says the hand population apart', () => {
    expect(handConfirmedWords({ confirmed: 1, disputed: 0 })).toBe('1 confirmed by hand');
    expect(handConfirmedWords({ confirmed: 1, disputed: 1 })).toBe('1 confirmed by hand · the check disagrees with 1 hand confirmation');
  });

  it('only "Can\'t tell" offers it', () => {
    const all: ClaudeTicketCriterionStatus[] = ['met', 'met_outside_code', 'partly_met', 'not_met', 'unclear', 'not_checked'];
    expect(all.filter(criterionOffersHandConfirm)).toEqual(['unclear']);
  });
});
