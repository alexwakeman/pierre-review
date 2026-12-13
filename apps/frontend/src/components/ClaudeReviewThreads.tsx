// Other reviewers' threads in the AI Review tab: what the run found about every OTHER reviewer's open
// thread (people and review bots). Each is a row of the tab's queue; `ThreadOpenItem` is its open item.
// `ThreadRow` is the card the AI Fix picker draws. Limn's own posted findings are the follow-up's.
//
// Rules (same as ClaudeReviewFollowUp.tsx):
//  - Every string from a comment or from Claude renders as PLAIN TEXT: no Markdown. The one href is
//    the thread's github.com link, through `safeExternalUrl`.
//  - Verdicts and counts come from the server's reconcile step, which never invents "addressed";
//    ordering and colours live in lib/claudeReviewFollowUp.ts.
//  - `draftReply` is a suggestion only. There is no route that posts it, so it offers Copy.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { THREAD_VALIDITY_LABEL, isThreadToFix } from '@pierre-review/shared';
import type { ClaudeThreadAssessment } from '@pierre-review/shared';
import {
  THREAD_VALIDITY_CLASS,
  anchorLabel,
  threadAddressedClass,
  threadNotCheckedReason,
} from '../lib/claudeReviewFollowUp.js';
import {
  CLAUDE_STATE_LABEL,
  CLAUDE_VALIDITY_LABEL,
  claudeStatePill,
  claudeValidityPill,
} from '../lib/claudeThreadMarker.js';
import { safeExternalUrl } from '../lib/ui.js';
import { CopyButton } from './CopyButton.js';
import { BotIcon, ChevronIcon, ExternalLinkIcon } from './Icons.js';
import { PrRefText } from './ReviewPrRefs.js';
import { REVIEW_CHIP, REVIEW_PROSE } from '../lib/reviewStyles.js';
import { useAiProviderName } from '../hooks/useAiCapabilities.js';

const CHIP = REVIEW_CHIP;
const MUTED = 'text-ui-mute';

// EXPORTED FOR THE AI FIX PICKER (AiFix/FixPicker.tsx): the same card with `actions={false}` (no
// Copy on the suggested reply) and its tick box in `selection`.
export function ThreadRow({
  t,
  muted,
  onOpenThread,
  actions = true,
  selection = null,
  notCheckedNote,
  by,
}: {
  t: ClaudeThreadAssessment;
  muted: boolean;
  onOpenThread?: (threadId: number) => void;
  // false ⇒ no buttons. Default true.
  actions?: boolean;
  // A leading control in the card's header (the fix picker's tick box).
  selection?: ReactNode;
  // Replaces the not-checked sentence (a thread the review never looked at has its own reason).
  notCheckedNote?: string;
  // The provider that ran the review (absent ⇒ Claude).
  by?: string;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const replyId = useId();
  const toFix = isThreadToFix(t);
  const href = safeExternalUrl(t.url);
  const label = anchorLabel(t.path, t.line);
  // The excerpt is clamped to three lines; More appears only when the clamp actually cut text.
  const excerptRef = useRef<HTMLParagraphElement>(null);
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = excerptRef.current;
    if (el != null && !expanded) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [t.excerpt, expanded]);
  const judged = t.validity !== 'not_checked' || t.addressed !== 'not_checked';
  const validityPill = claudeValidityPill(t.validity);
  const statePill = claudeStatePill(t.addressed, t.resolved === true);
  // The one-line reason sits under the pills; the longer explanation opens on demand (or stands in
  // for the reason on an older judgement that has none).
  const reason = t.reason != null && t.reason.trim() !== '' ? t.reason.trim() : null;
  const explanation = t.explanation != null && t.explanation !== '' ? t.explanation : null;
  const [whyOpen, setWhyOpen] = useState(false);
  return (
    <li
      // A surface-toned row (no stripe: its "Not addressed" chip already says it is still to fix).
      className={`rounded-ui bg-ui-surface px-3 py-2.5 text-body ${
        toFix ? '' : ''
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {selection}
        {/* The ONE thread vocabulary (lib/claudeThreadMarker.ts): validity, then state. */}
        {validityPill != null && (
          <span className={`${CHIP} ${THREAD_VALIDITY_CLASS[t.validity]}`}>
            {CLAUDE_VALIDITY_LABEL[validityPill]}
          </span>
        )}
        {judged && statePill != null && (
          <span
            className={`${CHIP} ${
              t.resolved === true
                ? 'bg-ui-raise text-ui-success'
                : threadAddressedClass(t)
            }`}
          >
            {CLAUDE_STATE_LABEL[statePill]}
          </span>
        )}
        {!judged && (
          <span className={`${CHIP} ${THREAD_VALIDITY_CLASS.not_checked}`}>
            {THREAD_VALIDITY_LABEL.not_checked}
          </span>
        )}
        {t.authorLogin != null && (
          <span className={muted ? 'text-ui-mute' : 'font-medium'}>
            @{t.authorLogin}
          </span>
        )}
        {t.authorIsBot && (
          <span className={`${CHIP} gap-1 bg-ui-raise text-ui-mute`}>
            <BotIcon size={12} />
            Bot
          </span>
        )}
        {t.carried && (
          <span className={`text-meta ${MUTED}`}>
            Unchanged since <span className="font-mono">{t.assessedAtHead.slice(0, 7)}</span>
          </span>
        )}
        {href != null && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="hit ml-auto inline-flex items-center gap-1 text-meta text-ui-ink hover:underline"
          >
            GitHub
            <ExternalLinkIcon size={11} />
          </a>
        )}
      </div>
      <div className="mt-0.5">
        {onOpenThread != null ? (
          <button
            type="button"
            onClick={() => onOpenThread(t.threadId)}
            className="hit break-all text-left font-mono text-meta text-ui-ink hover:underline"
          >
            {label}
          </button>
        ) : (
          <span className={`break-all font-mono text-meta ${MUTED}`}>{label}</span>
        )}
        {t.commentCount > 1 && (
          <span className={`ml-2 text-meta ${MUTED}`}>{t.commentCount} comments</span>
        )}
      </div>
      {t.excerpt !== '' && (
        <div className="mt-1">
          <p
            ref={excerptRef}
            className={`${REVIEW_PROSE} ${expanded ? '' : 'line-clamp-3'}`}
          >
            <PrRefText text={t.excerpt} />
          </p>
          {(clamped || expanded) && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              aria-expanded={expanded}
              className={`text-meta ${MUTED} hover:text-ui-ink`}
            >
              {expanded ? 'Less' : 'More'}
            </button>
          )}
        </div>
      )}
      {reason != null ? (
        <div className="mt-1">
          <p className={REVIEW_PROSE}>
            <PrRefText text={reason} />
          </p>
          {explanation != null && explanation !== reason && (
            <>
              <button
                type="button"
                onClick={() => setWhyOpen((o) => !o)}
                aria-expanded={whyOpen}
                className={`text-meta ${MUTED} hover:text-ui-ink`}
              >
                {whyOpen ? 'Less' : 'More'}
              </button>
              {whyOpen && (
                <p className={`mt-0.5 ${REVIEW_PROSE}`}>
                  <PrRefText text={explanation} />
                </p>
              )}
            </>
          )}
        </div>
      ) : explanation != null ? (
        <p className={`mt-1 ${REVIEW_PROSE}`}>
          <PrRefText text={explanation} />
        </p>
      ) : !judged ? (
        <p className={`mt-1 text-meta ${MUTED}`}>{notCheckedNote ?? threadNotCheckedReason(t, by)}</p>
      ) : null}
      {t.draftReply != null && t.draftReply !== '' && (
        <div className="mt-1">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setReplyOpen((o) => !o)}
              aria-expanded={replyOpen}
              aria-controls={replyId}
              className={`inline-flex items-center gap-1 text-meta ${MUTED} hover:text-ui-ink`}
            >
              <ChevronIcon dir={replyOpen ? 'down' : 'right'} size={11} />
              Suggested reply
            </button>
            {actions && <CopyButton text={t.draftReply} what="suggested reply" />}
          </div>
          {replyOpen && (
            <p
              id={replyId}
              className={`mt-0.5 rounded-ui bg-ui-raise px-2 py-1 ${REVIEW_PROSE}`}
            >
              {t.draftReply}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * ONE THREAD AS THE AI REVIEW TAB'S OPEN ITEM (the queue's right pane): the reviewer's words and the
 * AI's read as two visibly different blocks — the reviewer's on the page ground under their name, the
 * read on the AI surface under "<provider>'s read" — with the two scales asked as plain questions in
 * the app's own words ("Is the comment right?" Holds up / Partly / Doesn’t hold; "Is it done?" Open /
 * Partly addressed / Addressed / Resolved). No "Unchanged since" line: a carried judgement is the
 * normal case. Then the thread's actions, once: Show in Changes, Open on GitHub, and Copy on the
 * suggested reply. Plain text throughout (the module's rules).
 */
export function ThreadOpenItem({
  t,
  onOpenThread,
  by,
}: {
  t: ClaudeThreadAssessment;
  onOpenThread?: (threadId: number) => void;
  // The provider that judged it (absent ⇒ the active one).
  by?: string;
}): JSX.Element {
  const activeName = useAiProviderName();
  const name = by ?? activeName;
  const [whyOpen, setWhyOpen] = useState(false);
  const replyId = useId();
  const href = safeExternalUrl(t.url);
  const label = anchorLabel(t.path, t.line);
  const judged = t.validity !== 'not_checked' || t.addressed !== 'not_checked';
  const validityPill = claudeValidityPill(t.validity);
  const statePill = claudeStatePill(t.addressed, t.resolved === true);
  const reason = t.reason != null && t.reason.trim() !== '' ? t.reason.trim() : null;
  const explanation = t.explanation != null && t.explanation !== '' ? t.explanation : null;
  const lead = reason ?? explanation;
  const BTN =
    'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover touch:h-10 touch:px-3';
  return (
    <div className="space-y-3 text-body" data-testid="thread-detail">
      {onOpenThread != null ? (
        <button
          type="button"
          onClick={() => onOpenThread(t.threadId)}
          className="hit break-all text-left font-mono text-meta text-ui-ink hover:underline"
          title="Show this thread in the Changes tab"
        >
          {label}
        </button>
      ) : (
        <span className={`break-all font-mono text-meta ${MUTED}`}>{label}</span>
      )}
      {/* THE REVIEWER'S WORDS: on the page ground, under their name. */}
      <div className="space-y-1 border-l-2 border-ui-line pl-3" data-voice="reviewer">
        <div className="flex flex-wrap items-center gap-2 text-meta text-ui-mute">
          {t.authorLogin != null ? <span className="font-medium text-ui-ink">@{t.authorLogin}</span> : <span>Reviewer</span>}
          {t.authorIsBot && (
            <span className="inline-flex items-center gap-1">
              <BotIcon size={12} />
              Bot
            </span>
          )}
        </div>
        {t.excerpt !== '' ? (
          <p className={`${REVIEW_PROSE} whitespace-pre-wrap`}>
            <PrRefText text={t.excerpt} />
          </p>
        ) : (
          <p className={`text-meta ${MUTED}`}>No text.</p>
        )}
      </div>
      {/* THE AI'S READ: on the AI surface, the two scales as questions. */}
      <div className="space-y-1.5 rounded-ui border border-ai-border bg-ai-surface px-3 py-2.5" data-voice="ai">
        <div className="text-meta font-semibold text-ai-ink">{name}’s read</div>
        {judged ? (
          <>
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-body">
              <div className="flex gap-1.5">
                <dt className="text-ai-muted">Is the comment right?</dt>
                <dd className="text-ai-ink">{validityPill != null ? CLAUDE_VALIDITY_LABEL[validityPill] : THREAD_VALIDITY_LABEL.not_checked}</dd>
              </div>
              <div className="flex gap-1.5">
                <dt className="text-ai-muted">Is it done?</dt>
                <dd className="text-ai-ink">{statePill != null ? CLAUDE_STATE_LABEL[statePill] : THREAD_VALIDITY_LABEL.not_checked}</dd>
              </div>
            </dl>
            {lead != null && (
              <p className={`${REVIEW_PROSE} text-ai-ink`}>
                <PrRefText text={lead} />
              </p>
            )}
            {reason != null && explanation != null && explanation !== reason && (
              <>
                <button
                  type="button"
                  onClick={() => setWhyOpen((o) => !o)}
                  aria-expanded={whyOpen}
                  className="text-meta text-ai-muted hover:text-ai-ink"
                >
                  {whyOpen ? 'Less' : 'More'}
                </button>
                {whyOpen && (
                  <p className={`${REVIEW_PROSE} text-ai-ink`}>
                    <PrRefText text={explanation} />
                  </p>
                )}
              </>
            )}
          </>
        ) : (
          <p className="text-meta text-ai-muted">{threadNotCheckedReason(t, name)}</p>
        )}
      </div>
      {t.draftReply != null && t.draftReply !== '' && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span id={replyId} className={`text-meta font-medium ${MUTED}`}>
              Suggested reply
            </span>
            <CopyButton text={t.draftReply} what="suggested reply" />
          </div>
          <p aria-labelledby={replyId} className={`rounded-ui bg-ui-raise px-2 py-1 ${REVIEW_PROSE} whitespace-pre-wrap`}>
            {t.draftReply}
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {onOpenThread != null && (
          <button type="button" onClick={() => onOpenThread(t.threadId)} className={BTN}>
            Show in Changes
          </button>
        )}
        {href != null && (
          <a href={href} target="_blank" rel="noreferrer noopener" className={BTN}>
            Open on GitHub
            <ExternalLinkIcon size={11} />
          </a>
        )}
      </div>
    </div>
  );
}
