// THE WORK SUMMARY'S VALIDATOR (docs/CLAUDE-REVIEW.md § Work summaries). Pure. The model's text is
// cleaned and checked before it is stored:
//   • quotes, markdown marks and a leading "Summary:" label are stripped; whitespace folds to one space;
//   • at most WORK_SUMMARY_MAX_SENTENCES sentences — any after that are cut;
//   • REFUSED when empty, longer than WORK_SUMMARY_MAX_CHARS after the cut, or when it names a pull
//     request ("#123", "PR 12"), a repository (`owner/name`) or a URL. A refused answer is not stored.

export const WORK_SUMMARY_MAX_SENTENCES = 3;
export const WORK_SUMMARY_MAX_CHARS = 600;

export type WorkSummaryValidation =
  | { ok: true; summary: string }
  | { ok: false; reason: 'empty' | 'too_long' | 'pr_ref' | 'repo_name' | 'url' };

const URL_RE = /\b(?:https?:\/\/|www\.)\S/i;
// "#123", "PR 12", "PR#12", "pull request 12" — any way of naming one pull request.
const PR_RE = /(?:^|[^\w&])#\d+\b|\bPRs?\s*#?\s*\d+\b|\bpull\s+requests?\s*#?\s*\d+\b/i;
// `owner/name` — a repository's full name (and any other slash-joined word pair).
const REPO_RE = /\b[A-Za-z0-9][\w.-]*\/[\w.-]*[A-Za-z0-9]\b/;

/** The text cut into sentences (a sentence ends at . ! or ? followed by a space). */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** Clean and check one model answer. */
export function validateWorkSummary(raw: string): WorkSummaryValidation {
  let s = (raw ?? '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '');
  // Bullet marks at line starts, then bold/italic/code marks.
  s = s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '').replace(/[*_`]+/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  const unquote = (v: string): string => v.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  s = unquote(unquote(s).replace(/^(?:work\s+)?summary\s*:\s*/i, ''));
  if (s === '') return { ok: false, reason: 'empty' };
  if (URL_RE.test(s)) return { ok: false, reason: 'url' };
  if (PR_RE.test(s)) return { ok: false, reason: 'pr_ref' };
  if (REPO_RE.test(s)) return { ok: false, reason: 'repo_name' };
  let out = sentencesOf(s).slice(0, WORK_SUMMARY_MAX_SENTENCES).join(' ');
  if (!/[.!?]$/.test(out)) out = `${out}.`;
  if (out.length > WORK_SUMMARY_MAX_CHARS) return { ok: false, reason: 'too_long' };
  return { ok: true, summary: out };
}
