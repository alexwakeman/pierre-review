// "Not approved: High impact." says WHY: the blast-radius resolver's reasons, one sentence each.
import { describe, expect, it } from 'vitest';
import { heldReasonText, notApprovedOf } from './auto-verdict.js';

describe('heldReasonText — the impact hold', () => {
  it('names the level, then each reason the resolver gave (size included)', () => {
    expect(
      heldReasonText({
        heldReason: 'impact',
        impact: 'high',
        impactReasons: ['Touches a database migration', 'Spans 3 subsystems and 8 directories', '1,240 lines of code changed'],
      }),
    ).toBe('Not approved: High impact. Touches a database migration. Spans 3 subsystems and 8 directories. 1,240 lines of code changed.');
    // Size alone is still said: a GitHub reader sees no large-PR flag.
    expect(heldReasonText({ heldReason: 'impact', impact: 'medium', impactReasons: ['420 lines across 2 code files'] })).toBe(
      'Not approved: Medium impact. 420 lines across 2 code files.',
    );
  });

  it('keeps the one line with no reasons: unknown, and older records', () => {
    expect(heldReasonText({ heldReason: 'impact', impact: 'unknown' })).toBe('Not approved: impact unknown.');
    expect(heldReasonText({ heldReason: 'impact', impact: 'high' })).toBe('Not approved: High impact.');
    expect(heldReasonText({ heldReason: 'impact', impact: 'high', impactReasons: [] })).toBe('Not approved: High impact.');
  });

  it('is the reason of a held APPROVE', () => {
    expect(
      notApprovedOf(
        { wanted: 'APPROVE', submitted: 'COMMENT', heldReason: 'impact', impact: 'high', impactReasons: ['Touches CI workflows'] },
        null,
      ),
    ).toEqual({ heldReason: 'impact', text: 'Not approved: High impact. Touches CI workflows.' });
  });
});
