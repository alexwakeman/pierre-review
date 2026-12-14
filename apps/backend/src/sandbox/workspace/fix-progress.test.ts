import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { AI_FIX_PROGRESS_MAX_UPDATES, AI_FIX_PROGRESS_REASON_MAX } from '@pierre-review/shared';
import {
  applyFixProgress,
  FIX_PROGRESS_MARKER,
  fixProgressForNewTurn,
  fixProgressScriptSource,
  parseFixProgressLines,
  type RawFixProgress,
} from './fix-progress.js';

const NONCE = 'k3y9';
const REFS = ['F1', 'F2', 'T1', 'MERGE'];
const AT = '2026-12-13T10:00:00.000Z';
const line = (o: unknown, nonce = NONCE): string => `${FIX_PROGRESS_MARKER} ${nonce} ${JSON.stringify(o)}`;
const open = { open: true, refs: REFS, at: AT };

/** Run the script the agent gets, in a VM (no process is spawned): its printed lines and exit code. */
function runScript(args: string[], shown: string[] = REFS): { lines: string[]; code: number } {
  const lines: string[] = [];
  let code = 0;
  class Exit extends Error {}
  const src = fixProgressScriptSource({ refsFile: '/root/.limn/fix-refs.json', nonce: NONCE }).replace(/^#!.*\n/, '');
  try {
    runInNewContext(src, {
      require: (m: string) => {
        if (m !== 'fs') throw new Error(`unexpected require ${m}`);
        return { readFileSync: () => JSON.stringify({ repo: '/r', shown }) };
      },
      process: {
        argv: ['node', 'fix-progress.cjs', ...args],
        exit: (c: number) => {
          code = c;
          throw new Exit();
        },
      },
      console: { log: (s: string) => lines.push(s) },
      JSON,
    });
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
  }
  return { lines, code };
}

describe('the progress script (what the agent runs)', () => {
  it('prints ONE marker line with the fix nonce for a known ref, and the host reads it back', () => {
    const r = runScript(['F2', 'left', 'The', 'item', 'is', 'wrong.']);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toBe(line({ ref: 'F2', state: 'left', reason: 'The item is wrong.' }));
    expect(r.lines[1]).toBe('Noted: F2 left.');
    expect(parseFixProgressLines(r.lines.join('\n'), NONCE)).toEqual([{ ref: 'F2', state: 'left', reason: 'The item is wrong.' }]);
  });

  it('refuses an unknown ref, a bad state and a "left" with no reason (exit 1, no marker)', () => {
    for (const args of [['F9', 'fixed'], ['F1', 'done'], ['F1', 'left']]) {
      const r = runScript(args);
      expect(r.code).toBe(1);
      expect(r.lines.some((l) => l.startsWith(FIX_PROGRESS_MARKER))).toBe(false);
    }
  });
});

describe('parseFixProgressLines', () => {
  it('takes only lines that START with the marker and THIS fix nonce', () => {
    const out = [
      'building…',
      line({ ref: 'F1', state: 'working' }),
      `+${line({ ref: 'F2', state: 'fixed' })}`, // a diff line the agent printed
      line({ ref: 'F2', state: 'fixed' }, 'other'), // a line from the PR's text: no nonce
      `${FIX_PROGRESS_MARKER} ${NONCE} not json`,
      `${FIX_PROGRESS_MARKER} ${NONCE} [1,2]`,
      line({ ref: 'T1', state: 'fixed' }),
    ].join('\n');
    expect(parseFixProgressLines(out, NONCE)).toEqual([
      { ref: 'F1', state: 'working', reason: undefined },
      { ref: 'T1', state: 'fixed', reason: undefined },
    ]);
    expect(parseFixProgressLines(out, '')).toEqual([]);
  });

  it('reads at most 40 marker lines from one output', () => {
    const out = Array.from({ length: 60 }, () => line({ ref: 'F1', state: 'working' })).join('\n');
    expect(parseFixProgressLines(out, NONCE)).toHaveLength(40);
  });
});

describe('applyFixProgress (the server keeps what the agent SAID, checked)', () => {
  it('keeps the latest state per item, in first-said order', () => {
    const raw: RawFixProgress[] = [
      { ref: 'F2', state: 'working', reason: null },
      { ref: 'F1', state: 'working', reason: null },
      { ref: 'F2', state: 'fixed', reason: 'ignored for fixed' },
    ];
    const r = applyFixProgress(null, raw, open);
    expect(r.progress.items).toEqual([
      { ref: 'F2', state: 'fixed', reason: null, at: AT },
      { ref: 'F1', state: 'working', reason: null, at: AT },
    ]);
    expect(r.progress.updates).toBe(3);
    expect(r.taken).toBe(3);
  });

  it('⚠ drops an id that is not in the fix\'s frozen item list, and a bad state', () => {
    const r = applyFixProgress(null, [
      { ref: 'F99', state: 'fixed', reason: null },
      { ref: 'f1', state: 'fixed', reason: null },
      { ref: 7, state: 'fixed', reason: null },
      { ref: 'F1', state: 'done', reason: null },
      { ref: 'F1', state: 'left', reason: '   ' }, // left needs a reason
    ], open);
    expect(r.progress.items).toEqual([]);
    expect(r.progress.dropped).toBe(5);
    expect(r.taken).toBe(0);
  });

  it('⚠ clips an oversized reason and folds its whitespace', () => {
    const long = `Wrong\n\n${'x'.repeat(5_000)}`;
    const r = applyFixProgress(null, [{ ref: 'F1', state: 'left', reason: long }], open);
    const reason = r.progress.items[0]!.reason!;
    expect(reason.length).toBe(AI_FIX_PROGRESS_REASON_MAX);
    expect(reason.startsWith('Wrong x')).toBe(true);
    expect(reason.endsWith('…')).toBe(true);
  });

  it('⚠ takes at most AI_FIX_PROGRESS_MAX_UPDATES per turn (one notice when the cap is reached); a new turn starts the count again', () => {
    const many: RawFixProgress[] = Array.from({ length: AI_FIX_PROGRESS_MAX_UPDATES + 25 }, (_, i) => ({ ref: i % 2 ? 'F1' : 'F2', state: 'working', reason: null }));
    const r = applyFixProgress(null, many, open);
    expect(r.progress.updates).toBe(AI_FIX_PROGRESS_MAX_UPDATES);
    expect(r.progress.dropped).toBe(25);
    expect(r.capReached).toBe(true);
    // Past the cap: nothing taken, no second notice.
    const again = applyFixProgress(r.progress, [{ ref: 'T1', state: 'fixed', reason: null }], open);
    expect(again.taken).toBe(0);
    expect(again.capReached).toBe(false);
    expect(again.progress.items.map((i) => i.ref)).toEqual(['F2', 'F1']);
    // The next build turn: the states stay, the count starts again.
    const next = fixProgressForNewTurn(again.progress)!;
    expect(next.items).toEqual(again.progress.items);
    expect(applyFixProgress(next, [{ ref: 'T1', state: 'fixed', reason: null }], open).taken).toBe(1);
    expect(fixProgressForNewTurn(null)).toBeNull();
  });

  it('⚠ takes nothing outside a running build turn (after the report was read)', () => {
    const prev = applyFixProgress(null, [{ ref: 'F1', state: 'fixed', reason: null }], open).progress;
    const r = applyFixProgress(prev, [{ ref: 'F2', state: 'fixed', reason: null }], { ...open, open: false });
    expect(r.taken).toBe(0);
    expect(r.progress.items).toEqual(prev.items);
  });
});
