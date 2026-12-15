// NO THREADS TAB (2026-12-15): every review thread is a row of the Review tab, its open item the full
// thread card. Inline in the diff they still live in Changes; every thread link lands through ONE helper.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend changesThreads
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { PR_DETAIL_TABS } from '../src/store/filters.js';
import { createThreadResolveBus } from '../src/hooks/useResolveEvents.js';

const location = { pathname: '/app/', search: '' };
(globalThis as unknown as { window: unknown }).window = {
  location,
  history: { replaceState: (): void => {} },
};
const { readFromUrl } = await import('../src/hooks/useUrlState.js');

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string =>
  readFileSync(join(here, '../src/components', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('the threads live in the Review tab', () => {
  it('is no PR detail tab; Review follows Changes and always lists', () => {
    expect(PR_DETAIL_TABS as readonly string[]).not.toContain('threads');
    expect([...PR_DETAIL_TABS].slice(0, 4)).toEqual(['overview', 'activity', 'changes', 'claude_review']);
    expect(read('PrDetail.tsx')).toMatch(/const tabIds: Tab\[\] = \[\s*'overview',\s*'activity',\s*'changes',\s*'claude_review',/);
  });

  it('?prTab=threads opens Review, keeping the named thread', () => {
    location.search = '?view=pr-detail:5&prTab=threads&thread=9';
    const out = readFromUrl();
    expect(out.prDetailTab).toEqual({ prId: 5, tab: 'claude_review' });
    expect(out.selectedThreadId).toBe(9);
  });

  it('every thread selection is shown through ONE helper; rung 4 opens its Review row', () => {
    const src = read('PrDetail.tsx');
    // The selected-thread effect and the Pending comment-card jump both go through showThread.
    expect(src.match(/showThread\(selectedThreadId\)/g)).toHaveLength(1);
    expect(src).toMatch(/showThread\(thread\.id\)/);
    expect(src).toMatch(/onOpenThread=\{showThread\}/);
    const show = src.slice(src.indexOf('const showThread = '), src.indexOf('const openPrFocused'));
    expect(show).toMatch(/setReviewSelect\(\{ id: `thread:\$\{threadId\}`/);
    expect(show).toMatch(/setPrDetailTab\(prId, 'claude_review'\)/);
  });

  it('keeps the guarded presets and "Show in context"', () => {
    const detail = read('PrDetail.tsx');
    expect(detail).toMatch(/selectedPrId === prId \? rawThreadStateFilter : EMPTY_THREAD_STATE_FILTER/);
    expect(detail).toMatch(/<ClaudeReviewTab[\s\S]*?openInChangesFor=\{openInChangesFor\}[\s\S]*?selectRequest=\{reviewSelect\}[\s\S]*?only=\{reviewOnly\}/);
    const rows = read('ReviewTabThreads.tsx');
    // The rows are the SYNCED threads, never a run's.
    expect(rows).toMatch(/pr\.threads\s*\.filter\(\(t\) => !skip\.has\(t\.id\)\)/);
    expect(rows).toMatch(/openInChanges=\{openInChangesFor\?\.\(t\) \?\? null\}/);
  });
});

describe('the Changes tab sticky bar', () => {
  it('is sticky, has no Threads only toggle, and no file delta', () => {
    const src = read('ChangesTab.tsx');
    const header = src.slice(src.indexOf('function Header('), src.indexOf('export function ChangesTab('));
    // Pins under PrDetail's sticky tab strip below md (`--pr-tabs-h`, 0 from md up).
    expect(header).toMatch(/className="sticky top-\[var\(--pr-tabs-h,0px\)\] z-30/);
    expect(src).not.toMatch(/threadsOnly|Threads only|changes-threads/);
    // The PR header already states these.
    expect(header).not.toMatch(/changedFilesCount|pr\.additions|pr\.deletions/);
  });
});

describe('a resolve collapses its inline thread', () => {
  it('the bus reaches only the thread that was resolved, until it unsubscribes', () => {
    const bus = createThreadResolveBus();
    const a = vi.fn();
    const b = vi.fn();
    const offA = bus.subscribe(1, a);
    bus.subscribe(2, b);
    bus.emit({ threadId: 1, resolved: true });
    expect(a).toHaveBeenCalledWith(true);
    expect(b).not.toHaveBeenCalled();
    offA();
    bus.emit({ threadId: 1, resolved: false });
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('the inline pill shuts on a resolve and opens on an unresolve', () => {
    expect(read('diff/FileDiffView.tsx')).toMatch(
      /bus\.subscribe\(thread\.id, \(resolved\) => decide\(!resolved\)\)/,
    );
  });

  it('ChangesTab records the decision before telling the pill, so an unmounted pill comes back shut', () => {
    const src = read('ChangesTab.tsx');
    const set = src.indexOf('threadOpenMemory.set(e.threadId, !e.resolved)');
    const emit = src.indexOf('resolveBus.emit(e)');
    expect(set).toBeGreaterThan(0);
    expect(emit).toBeGreaterThan(set);
  });
});
