// ONE failing check and what Claude found about it — the row of the Claude Review tab's "CI check"
// section (CiCheckSection.tsx). It renders a CI review's item and, as history, an older code
// review's stored CI diagnosis (the same `ClaudeCiFailure` shape).
//
// Rules (same as ClaudeReviewThreads.tsx):
//  - Every string from a check or from Claude renders as PLAIN TEXT: no Markdown. The one href is
//    the check's details page, through `safeExternalUrl` — never a log download URL (the server
//    never sends one).
//  - Causes come from the server's reconcile step, which never invents one; ordering, pills and
//    sentences live in lib/claudeReviewCi.ts.
import { useId, useState, type ReactNode } from 'react';
import type { AiProviderName, ClaudeCiFailure, ClaudeFindingSide } from '@pierre-review/shared';
import { CI_CATEGORY_CLASS, CI_CATEGORY_LABEL, ciNotCheckedSentence } from '../lib/claudeReviewCi.js';
import { anchorLabel } from '../lib/claudeReviewFollowUp.js';
import { safeExternalUrl } from '../lib/ui.js';
import { ChevronIcon, ExternalLinkIcon } from './Icons.js';
import { PrRefText } from './ReviewPrRefs.js';
import { REVIEW_CHIP, REVIEW_ITEM_TITLE, REVIEW_PROSE } from '../lib/reviewStyles.js';

const CHIP = REVIEW_CHIP;
const MUTED = 'text-ui-mute';

type OpenInChanges = (path: string, line: number | null, side: ClaudeFindingSide) => void;

function FileRef({
  path,
  line,
  changedPaths,
  onOpenInChanges,
}: {
  path: string;
  line: number | null;
  changedPaths: ReadonlySet<string>;
  onOpenInChanges?: OpenInChanges;
}): JSX.Element {
  const label = anchorLabel(path, line);
  // A BUTTON into the Changes tab only for a file the PR touches; otherwise plain text.
  if (onOpenInChanges != null && changedPaths.has(path)) {
    return (
      <button
        type="button"
        onClick={() => onOpenInChanges(path, line, 'RIGHT')}
        className="hit break-all text-left font-mono text-meta text-ui-ink hover:underline"
      >
        {label}
      </button>
    );
  }
  return <span className={`break-all font-mono text-meta ${MUTED}`}>{label}</span>;
}

export function CiFailureRow({
  f,
  suggestion = null,
  changedPaths,
  onOpenInChanges,
  selection = null,
  by,
  variant = 'card',
}: {
  // 'pane': the AI Review tab's open item, whose header already names the check and the cause: no
  // card border, no check name, no cause line, "Why" open.
  variant?: 'card' | 'pane';
  f: ClaudeCiFailure;
  // A CI review item's short description of the fix (null on history rows and when Claude has none).
  suggestion?: string | null;
  changedPaths: ReadonlySet<string>;
  onOpenInChanges?: OpenInChanges;
  // A leading control in the card's header (the AI Fix picker's tick box). The row has no buttons.
  selection?: ReactNode;
  // The provider that ran the CI review (absent ⇒ Claude).
  by?: AiProviderName;
}): JSX.Element {
  const pane = variant === 'pane';
  const [open, setOpen] = useState(pane);
  const explanationId = useId();
  const href = safeExternalUrl(f.url);
  const diagnosed = f.status === 'diagnosed';
  const fixable = diagnosed && f.fixableInPr === true;
  const Root = pane ? 'div' : 'li';
  return (
    <Root
      className={pane ? 'text-body' : `rounded-ui border px-3 py-2 text-body ${
        fixable ? 'border-ui-line' : 'border-ui-line'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {selection}
        {diagnosed && f.category != null ? (
          <span className={`${CHIP} ${CI_CATEGORY_CLASS[f.category]}`}>
            {CI_CATEGORY_LABEL[f.category]}
          </span>
        ) : (
          <span className={`${CHIP} ${CI_CATEGORY_CLASS.unclear}`}>Not checked</span>
        )}
        {!pane && <span className={`break-all ${REVIEW_ITEM_TITLE}`}>{f.checkName}</span>}
        {diagnosed && typeof f.confidence === 'number' && (
          <span className={`text-meta ${MUTED}`}>Confidence {f.confidence}%</span>
        )}
        {f.step != null && <span className={`break-all text-meta ${MUTED}`}>Step: {f.step}</span>}
        {diagnosed && f.fixableInPr === false && (
          <span className={`text-meta ${MUTED}`}>Not from this change</span>
        )}
        {f.carried && !pane && (
          <span className={`text-meta ${MUTED}`}>
            Unchanged since <span className="font-mono">{f.assessedAtHead.slice(0, 7)}</span>
          </span>
        )}
        {href != null && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="hit ml-auto inline-flex items-center gap-1 text-meta text-ui-ink hover:underline"
          >
            Details
            <ExternalLinkIcon size={11} />
          </a>
        )}
      </div>
      {diagnosed ? (
        <>
          {f.cause != null && (!pane || f.cause.trim().includes('\n')) && (
            <p className={`mt-1 ${REVIEW_PROSE}`}>
              <PrRefText text={f.cause} />
            </p>
          )}
          {suggestion != null && suggestion !== '' && (
            <p className={`mt-1 ${REVIEW_PROSE}`}>
              <span className="font-medium">Fix: </span>
              <PrRefText text={suggestion} />
            </p>
          )}
          {f.explanation != null && f.explanation !== '' && (
            <div className="mt-0.5">
              <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                aria-controls={explanationId}
                className={`inline-flex items-center gap-1 text-meta ${MUTED} hover:text-ui-ink`}
              >
                <ChevronIcon dir={open ? 'down' : 'right'} size={11} />
                Why
              </button>
              {open && (
                <p id={explanationId} className={`mt-0.5 ${REVIEW_PROSE}`}>
                  <PrRefText text={f.explanation} />
                </p>
              )}
            </div>
          )}
          {f.relatedFiles.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
              {f.relatedFiles.map((r) => (
                <FileRef
                  key={`${r.path}:${r.line ?? ''}`}
                  path={r.path}
                  line={r.line}
                  changedPaths={changedPaths}
                  onOpenInChanges={onOpenInChanges}
                />
              ))}
            </div>
          )}
        </>
      ) : (
        <p className={`mt-1 text-meta ${MUTED}`}>{ciNotCheckedSentence(f.notCheckedReason, by)}</p>
      )}
    </Root>
  );
}
