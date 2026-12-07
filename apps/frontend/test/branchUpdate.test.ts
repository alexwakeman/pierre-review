// "Rebase on main" / "Merge main in" (lib/branchUpdate.ts): what each surface may offer, from the
// live merge options, and the words it uses.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PrMergeOptions } from '@pierre-review/shared';
import {
  behindText,
  branchUpdateLabel,
  branchUpdateNoteText,
  branchUpdateOffer,
} from '../src/lib/branchUpdate.js';
import { useBranchUpdates } from '../src/store/branchUpdates.js';

const src = (p: string): string => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

function options(over: Partial<PrMergeOptions> = {}): PrMergeOptions {
  return {
    allowedMethods: ['merge'],
    defaultMethod: 'merge',
    mergeable: true,
    mergeStateStatus: 'clean',
    conflicts: false,
    behind: true,
    blocked: false,
    behindBy: 3,
    baseRef: 'main',
    canUpdateBranch: true,
    canRebaseUpdate: true,
    mergeQueue: null,
    autoMerge: { allowedByRepo: true, armed: null },
    ...over,
  } as PrMergeOptions;
}

const read = (o: PrMergeOptions | undefined, isLoading = false, isError = false) => ({ options: o, isLoading, isError });

describe('branchUpdateOffer', () => {
  it('offers both strategies, naming the real base, when the base has moved on', () => {
    expect(branchUpdateOffer(read(options()))).toEqual({
      kind: 'offer',
      baseRef: 'main',
      behindBy: 3,
      strategies: ['rebase', 'merge'],
    });
    // A stacked PR's base is another PR's branch — named, never "main".
    const stacked = branchUpdateOffer(read(options({ baseRef: 'feature/auth' })));
    expect(stacked.kind === 'offer' && stacked.baseRef).toBe('feature/auth');
  });

  it('offers merge only where the server cannot rebase', () => {
    const o = branchUpdateOffer(read(options({ canRebaseUpdate: false })));
    expect(o.kind === 'offer' && o.strategies).toEqual(['merge']);
  });

  it('offers nothing when the branch is up to date', () => {
    expect(branchUpdateOffer(read(options({ behind: false, behindBy: 0, canUpdateBranch: false })))).toEqual({
      kind: 'none',
      why: 'current',
      baseRef: 'main',
    });
  });

  it('offers nothing on a conflict — an update cannot fix it', () => {
    expect(branchUpdateOffer(read(options({ conflicts: true, canUpdateBranch: false })))).toMatchObject({
      kind: 'none',
      why: 'conflicts',
    });
  });

  it('offers nothing while GitHub\'s merge queue holds the PR', () => {
    const queue = { enabled: true, inQueue: true, position: 1, state: 'QUEUED', estimatedTimeToMergeMs: null };
    expect(branchUpdateOffer(read(options({ mergeQueue: queue })))).toMatchObject({ kind: 'none', why: 'queued' });
  });

  it('says checking until the answer is in, and unknown when it failed', () => {
    expect(branchUpdateOffer(read(undefined, true))).toEqual({ kind: 'checking' });
    expect(branchUpdateOffer(read(undefined, false, true))).toEqual({ kind: 'unknown' });
  });

  it('never reports a negative count', () => {
    const o = branchUpdateOffer(read(options({ behindBy: -1 })));
    expect(o.kind === 'offer' && o.behindBy).toBe(0);
  });
});

describe('the words', () => {
  it('labels the two verbs with the base', () => {
    expect(branchUpdateLabel('rebase', 'main')).toBe('Rebase on main');
    expect(branchUpdateLabel('merge', 'develop')).toBe('Merge develop in');
  });

  it('says how far behind, or just behind', () => {
    expect(behindText(1, 'main')).toBe('1 commit behind main');
    expect(behindText(4, 'main')).toBe('4 commits behind main');
    expect(behindText(0, 'main')).toBe('Behind main');
  });

  it('the toast line follows the state', () => {
    const n = { prNumber: 12, baseRef: 'main', strategy: 'rebase' as const };
    expect(branchUpdateNoteText({ ...n, state: 'running' })).toBe('Rebasing #12 on main');
    expect(branchUpdateNoteText({ ...n, state: 'done' })).toBe('Rebased #12 on main');
    expect(branchUpdateNoteText({ ...n, strategy: 'merge', state: 'done' })).toBe('Merged main into #12');
    expect(branchUpdateNoteText({ ...n, state: 'failed' })).toBe('Couldn’t update #12');
  });
});

describe('the branch updates store', () => {
  afterEach(() => useBranchUpdates.setState({ entries: [] }));

  it('one entry per PR: a newer start replaces it', () => {
    const s = useBranchUpdates.getState();
    s.start({ prId: 1, prNumber: 10, baseRef: 'main', strategy: 'rebase' });
    s.start({ prId: 1, prNumber: 10, baseRef: 'main', strategy: 'merge' });
    expect(useBranchUpdates.getState().entries).toHaveLength(1);
    expect(useBranchUpdates.getState().entries[0]?.strategy).toBe('merge');
  });

  it('finishes into done or failed, and clear() keeps only the running ones', () => {
    const s = useBranchUpdates.getState();
    const a = s.start({ prId: 1, prNumber: 10, baseRef: 'main', strategy: 'rebase' });
    const b = s.start({ prId: 2, prNumber: 20, baseRef: 'main', strategy: 'rebase' });
    s.start({ prId: 3, prNumber: 30, baseRef: 'main', strategy: 'rebase' });
    s.finish(a, null);
    s.finish(b, 'This PR conflicts with the base branch.');
    const states = useBranchUpdates.getState().entries.map((e) => [e.prId, e.state, e.error]);
    expect(states).toEqual([
      [1, 'done', null],
      [2, 'failed', 'This PR conflicts with the base branch.'],
      [3, 'running', null],
    ]);
    useBranchUpdates.getState().clear();
    expect(useBranchUpdates.getState().entries.map((e) => e.prId)).toEqual([3]);
  });
});

describe('where the update lives', () => {
  it('is no longer inside the Merge panel', () => {
    const merge = src('components/MergeControl.tsx');
    expect(merge).not.toMatch(/updatePrBranch|startBranchUpdate|Update branch|canUpdateBranch/);
  });

  it('sits in the PR pane\'s actions row, read eagerly only there (the reveal is the click)', () => {
    const row = src('components/pr/PrActionsRow.tsx');
    expect(row).toMatch(/<BranchUpdateControl prId=\{pr\.id\} prNumber=\{pr\.number\} eager \/>/);
    // The Pending card mounts it collapsed: nothing on the board fetches on mount.
    const cards = src('components/Activity/AttentionCards.tsx');
    expect(cards).toMatch(/<BranchUpdateControl prId=\{card\.prId\} prNumber=\{card\.prNumber\} \/>/);
    const control = src('components/BranchUpdateControl.tsx');
    expect(control).toMatch(/useState\(eager\)/);
    expect(control).toMatch(/useMergeOptions\(prId, open\)/);
  });
});
