// THE CRITERIA MAP (docs/FRONTEND.md § The story view → Acceptance criteria) and A ONE-PR TICKET'S DESIGN.
//
// Pins:
//   1. No lines and no measuring: the map is no longer a section of its own (2026-12); each criterion row
//      of the ledger (Ticket/StoryLedger.tsx) opens to show the pull requests and how they meet it.
//   2. The ledger folds the map from the review ALREADY LOADED: no request of its own.
//   3. `soloDesignPr`: only a story read that counts exactly ONE member stands in that PR's design.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/criteriaMap.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { soloDesignPr } from '../src/lib/sequenceDiagrams.js';

const src = (p: string): string => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

describe('the map inside the ledger', () => {
  const ledger = src('components/Ticket/StoryLedger.tsx');
  it('draws no lines and measures nothing; no separate section', () => {
    expect(ledger).not.toMatch(/<svg|<path|ResizeObserver|criteriaMapLayout/);
    expect(ledger).not.toContain('data-story-section="criteria-map"');
  });
  it('each criterion row opens to the PRs that meet it, folded from the loaded review', () => {
    expect(ledger).toMatch(/criteriaMap\(a\?\.criteria \?\? \[\], review\.members\)/);
    expect(ledger).toMatch(/<MapLine key=\{l\.prId\} link=\{l\}/);
    expect(ledger).toContain('data-testid="criterion-detail"');
    // No read of its own: no hook from hooks/.
    expect(ledger).not.toMatch(/from '\.\.\/\.\.\/hooks\//);
  });
});

describe('soloDesignPr', () => {
  const pr = { prId: 7, repo: 'acme/api', number: 7, title: 't', state: 'open' as const, headSha: 'a'.repeat(40) };
  it('stands in the one PR only while the story counts one', () => {
    expect(soloDesignPr({ memberCount: 1, soloPr: pr })).toBe(pr);
    expect(soloDesignPr({ memberCount: 2, soloPr: pr })).toBeNull();
    expect(soloDesignPr({ memberCount: 1 })).toBeNull();
    expect(soloDesignPr(undefined)).toBeNull();
  });
  it('the Design panel draws it, with that PR\'s own redraw', () => {
    expect(src('components/Ticket/StoryDetails.tsx')).toMatch(/const solo = design\.solo;\s*if \(solo != null\) \{/);
    expect(src('components/Activity/StoryDesignSection.tsx')).toMatch(/useRedrawPrDiagram\(soloId\)/);
  });
});
