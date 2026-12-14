// SAME ISSUE, THE SERVER'S CHECK (docs/CLAUDE-REVIEW.md § Same issue). A finding and a thread judgement
// may name the OTHER items of the same run that describe the same defect, by the refs the run was shown:
// a review thread's 'R2' and an earlier finding's 'P1'. The model's list is UNTRUSTED: only a ref this
// run actually sent survives, resolved to the item's stable key ('thread:<review_threads.id>',
// 'finding:<earlier finding id>'); unknown, malformed, repeated and self refs are dropped and the list is
// capped at SAME_ISSUE_MAX. The shared fold (`sameIssueSets`) closes the links on read. Pure.
import { SAME_ISSUE_MAX } from '@pierre-review/shared';

/** The refs a run was shown, each with the key it stands for. */
export function sameIssueRefMap(opts: {
  // The follow-up items (P refs). Only an item shown to the model (`ref` set) can be named.
  followUpItems?: ReadonlyArray<{ ref: string | null; priorFindingId: number }> | null;
  // The thread plan's sent threads (R refs).
  threads?: ReadonlyArray<{ ref: string; thread: { threadId: number } }> | null;
}): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of opts.followUpItems ?? []) {
    if (it.ref) out.set(it.ref.trim().toUpperCase(), `finding:${it.priorFindingId}`);
  }
  for (const s of opts.threads ?? []) out.set(s.ref.trim().toUpperCase(), `thread:${s.thread.threadId}`);
  return out;
}

/**
 * The model's raw `sameAs` → the keys of items this run sent. `self`: the item's own key (a thread
 * naming itself is dropped). Never throws; anything but an array of strings is [].
 */
export function resolveSameIssueRefs(raw: unknown, refs: ReadonlyMap<string, string>, self?: string): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== 'string' || r.length > 16) continue;
    const key = refs.get(r.trim().toUpperCase());
    if (key == null || key === self || out.includes(key)) continue;
    out.push(key);
    if (out.length >= SAME_ISSUE_MAX) break;
  }
  return out;
}
