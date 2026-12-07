import { create } from 'zustand';
import type { BranchUpdateStrategy } from '../lib/branchUpdate.js';

// THE BRANCH UPDATES THE READER STARTED THIS SESSION ("Rebase on main" / "Merge main in"), for the
// one toast that reports them (components/BranchUpdateToast.tsx). An update is usually started from
// a menu that closes as it is pressed, so the toast is where it says it is running, that it landed,
// or why it failed. Transient, never persisted. One entry per PR: a newer start replaces it.

/** How long a finished update stays on its toast. A failure stays until dismissed. */
export const BRANCH_UPDATE_DONE_MS = 6_000;

export interface BranchUpdateEntry {
  /** Bumped per start, so a timer never clears a newer entry. */
  id: number;
  prId: number;
  prNumber: number;
  baseRef: string;
  strategy: BranchUpdateStrategy;
  state: 'running' | 'done' | 'failed';
  error: string | null;
}

interface BranchUpdatesStore {
  entries: BranchUpdateEntry[];
  start: (e: Omit<BranchUpdateEntry, 'id' | 'state' | 'error'>) => number;
  finish: (id: number, error: string | null) => void;
  /** With an id: only that entry. Without: every finished one. */
  clear: (id?: number) => void;
}

let seq = 0;

export const useBranchUpdates = create<BranchUpdatesStore>((set) => ({
  entries: [],
  start: (e) => {
    const id = ++seq;
    set((s) => ({
      entries: [...s.entries.filter((x) => x.prId !== e.prId), { ...e, id, state: 'running', error: null }],
    }));
    return id;
  },
  finish: (id, error) =>
    set((s) => ({
      entries: s.entries.map((x) => (x.id === id ? { ...x, state: error == null ? 'done' : 'failed', error } : x)),
    })),
  clear: (id) =>
    set((s) => ({
      entries: s.entries.filter((x) => (id == null ? x.state === 'running' : x.id !== id)),
    })),
}));
