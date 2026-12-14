import type { ClaudeFindingSide } from '@pierre-review/shared';
import type {
  ReviewFinding,
  ReviewFollowUpReport,
  ReviewThreadReport,
} from '../platform/contract.js';
// ⚠ `import type` ONLY — the payload type is zod-inferred, and a value import would pull zod in
// wherever this module is loaded. It is reached only from the dynamically imported agent anyway.
import type { SubmitReviewPayload } from './schema.js';
import { buildAnchorIndex, extractHunk, isFindingAnchored } from './post-review.js';

export interface MappedReview {
  scope: SubmitReviewPayload['scopeUsed'];
  summary: string;
  verdict: SubmitReviewPayload['verdict'];
  findings: ReviewFinding[];
  // Passed through VERBATIM; the plugin validates coverage against what it sent.
  followUp?: ReviewFollowUpReport[];
  threads?: ReviewThreadReport[];
  // A docs run's `docReferences`, raw.
  docReferences?: unknown;
  // An open-points run's `openPoints`, raw (the manager reconciles it).
  openPoints?: unknown;
  // A push-summary run's `pushSummary`, raw (the manager cleans it).
  pushSummary?: unknown;
}

/**
 * Turn the model's `submit_review` payload into the seam's result half: anchor every finding
 * against the noise-stripped diff (`anchored` / `fileInDiff` / `diffHunk`, the load-bearing
 * posting inputs) and carry the model's `priorRef`, `followUp` and `threads` through untouched.
 * Pure — split out of agent.ts so it can be tested without the SDK.
 */
export function mapSubmittedReview(payload: SubmitReviewPayload, strippedDiff: string): MappedReview {
  const index = buildAnchorIndex(strippedDiff);
  // Praise is never a finding (the schema no longer offers it). Drop any that arrives anyway — a
  // laxer parse, a replayed payload — so nothing praise-shaped is stored, counted or posted.
  const submitted = payload.findings.filter((f) => (f.severity as string) !== 'praise');
  const findings: ReviewFinding[] = submitted.map((f) => {
    const side: ClaudeFindingSide = f.side === 'LEFT' ? 'LEFT' : 'RIGHT';
    const line = f.line ?? null;
    return {
      path: f.path,
      line,
      side,
      severity: f.severity,
      title: f.title,
      body: f.body,
      suggestion: f.suggestion ?? null,
      diffHunk: extractHunk(strippedDiff, f.path, line, side),
      anchored: isFindingAnchored(index, f.path, line, side),
      // Whether the file is part of the PR diff at all — distinguishes an unanchored
      // finding that posts inline on the file's first change from one that posts PR-level.
      fileInDiff: index.has(f.path),
      priorRef: f.priorRef ?? null,
      lens: f.lens ?? null,
      // Only a docs run's shape has it; carried raw, checked by the manager.
      ...(f.docRefs !== undefined ? { docRefs: f.docRefs } : {}),
      // Raw; the manager keeps only refs the run was shown (claude-review/same-issue.ts).
      ...(f.sameAs != null ? { sameAs: f.sameAs } : {}),
    };
  });
  return {
    scope: payload.scopeUsed,
    summary: payload.summary,
    verdict: payload.verdict,
    findings,
    ...(payload.followUp !== undefined ? { followUp: payload.followUp } : {}),
    ...(payload.threads !== undefined ? { threads: payload.threads } : {}),
    ...(payload.docReferences !== undefined ? { docReferences: payload.docReferences } : {}),
    ...(payload.openPoints !== undefined && payload.openPoints !== null ? { openPoints: payload.openPoints } : {}),
    ...(payload.pushSummary !== undefined && payload.pushSummary !== null ? { pushSummary: payload.pushSummary } : {}),
  };
}
