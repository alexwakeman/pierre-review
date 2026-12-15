// SONARCLOUD in the Review tab (docs/SONARCLOUD.md § The review tab): each issue is a row of the
// review list (`SonarIssueRow variant="pane"` is its open item); the gate, measures, Refresh and the one
// "Post SonarCloud findings" review sit in the list's tools (`ClaudeReviewSonarTools`). The CARD
// (`SonarIssueRow`) is also what the AI Fix picker draws for a SonarCloud item, with a tick box in
// `selection` and no buttons (it has none of its own).
//
// Rules:
//  - Every string from SonarCloud renders as PLAIN TEXT. The one href is SonarCloud's own page for
//    the issue, through `safeExternalUrl`.
//  - The tools read the STORED snapshot (no SonarCloud call on mount); Refresh is a button.
//  - They are absent when the workspace has no SonarCloud set up and nothing was ever stored.
import { useId, useState, type ReactNode } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import {
  SONAR_SEVERITY_LABEL,
  sonarGateItems,
  sonarMetricLabel,
  sonarMetricValue,
  type ClaudeFindingSide,
  type SonarIssue,
  type SonarSeverity,
  type SonarSnapshot,
} from '@pierre-review/shared';
import { safeExternalUrl } from '../lib/ui.js';
import { REVIEW_CHIP, REVIEW_ITEM_TITLE, REVIEW_META, REVIEW_PROSE } from '../lib/reviewStyles.js';
import { usePostPrSonar, usePrSonar, useRefreshPrSonar } from '../hooks/useSonar.js';
import { ChevronIcon, ExternalLinkIcon } from './Icons.js';
import { InfoButton } from './InfoModal.js';

const MUTED = 'text-ui-mute';
const SEVERITY_TONE: Record<SonarSeverity, string> = {
  blocker: 'bg-ui-danger/10 text-ui-danger',
  critical: 'bg-ui-danger/10 text-ui-danger',
  major: 'bg-ui-raise text-ui-warn',
  minor: 'bg-ui-raise text-ui-warn',
  info: 'bg-ui-raise text-ui-mute',
};
const TYPE_LABEL: Record<string, string> = {
  BUG: 'Bug',
  VULNERABILITY: 'Vulnerability',
  CODE_SMELL: 'Code smell',
  SECURITY_HOTSPOT: 'Security hotspot',
  QUALITY_GATE: 'Quality gate',
};
const BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2 text-meta text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-40 touch:h-10 touch:px-3';

type OpenInChanges = (path: string, line: number | null, side: ClaudeFindingSide) => void;

function where(it: SonarIssue): string | null {
  if (!it.path) return null;
  if (it.line == null) return it.path;
  return it.endLine != null && it.endLine !== it.line ? `${it.path}:${it.line}-${it.endLine}` : `${it.path}:${it.line}`;
}

/** One SonarCloud issue or hotspot. */
export function SonarIssueRow({
  issue: it,
  changedPaths,
  onOpenInChanges,
  selection = null,
  variant = 'card',
}: {
  issue: SonarIssue;
  changedPaths?: ReadonlySet<string>;
  onOpenInChanges?: OpenInChanges;
  // A leading control in the card's header (the AI Fix picker's tick box).
  selection?: ReactNode;
  // 'pane': the AI Review tab's open item, whose header already says the kind, severity and message:
  // no card border, no chip row, the message only when it runs past its first line, "How to fix" open.
  variant?: 'card' | 'pane';
}): JSX.Element {
  const pane = variant === 'pane';
  const [open, setOpen] = useState(pane);
  const fixId = useId();
  const href = safeExternalUrl(it.url);
  const loc = where(it);
  const type = it.type ? TYPE_LABEL[it.type] ?? it.type : null;
  const guidance = it.howToFix ?? it.whyIsThisAnIssue;
  const Root = pane ? 'div' : 'li';
  const messageRest = it.message.trim().split('\n').length > 1;
  return (
    <Root className={pane ? 'text-body' : 'rounded-ui border border-ui-line px-3 py-2 text-body'}>
      {!pane && (
      <div className="flex flex-wrap items-center gap-2">
        {selection}
        <span className={`${REVIEW_CHIP} ${SEVERITY_TONE[it.severity]}`}>{SONAR_SEVERITY_LABEL[it.severity]}</span>
        {type != null && <span className={`text-meta ${MUTED}`}>{type}</span>}
        <span className={`break-all text-meta ${MUTED}`}>{it.ruleName ?? it.rule}</span>
        {it.effort != null && <span className={`text-meta ${MUTED}`}>{it.effort} to fix</span>}
        {href != null && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="hit ml-auto inline-flex items-center gap-1 text-meta text-ui-ink hover:underline"
          >
            SonarCloud
            <ExternalLinkIcon size={11} />
          </a>
        )}
      </div>
      )}
      {(!pane || messageRest) && <p className={`mt-1 ${pane ? '' : REVIEW_ITEM_TITLE} ${REVIEW_PROSE} whitespace-pre-wrap`}>{it.message}</p>}
      {pane && <p className={`break-all text-meta ${MUTED}`}>Rule: {it.ruleName ?? it.rule}</p>}
      {loc != null &&
        (onOpenInChanges != null && it.path != null && changedPaths?.has(it.path) ? (
          <button
            type="button"
            onClick={() => onOpenInChanges(it.path!, it.line, 'RIGHT')}
            className="hit mt-0.5 break-all text-left font-mono text-meta text-ui-ink hover:underline"
          >
            {loc}
          </button>
        ) : (
          <div className={`mt-0.5 break-all font-mono text-meta ${MUTED}`}>{loc}</div>
        ))}
      {it.code.length > 0 && (
        <pre className="mt-1 overflow-x-auto rounded-ui bg-ui-surface px-2 py-1 font-mono text-meta leading-snug">
          {it.code.map((c) => (
            <div
              key={c.line}
              className={c.flagged ? 'bg-ui-raise text-ui-ink' : 'text-ui-mute'}
            >
              <span className="mr-2 inline-block w-8 select-none text-right text-ui-mute">{c.line}</span>
              {c.code}
            </div>
          ))}
        </pre>
      )}
      {guidance != null && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={fixId}
            className={`inline-flex items-center gap-1 text-meta ${MUTED} hover:text-ui-ink`}
          >
            <ChevronIcon dir={open ? 'down' : 'right'} size={11} />
            {it.howToFix != null ? 'How to fix' : 'Why it matters'}
          </button>
          {open && (
            <p id={fixId} className={`mt-0.5 ${REVIEW_PROSE}`}>
              {guidance}
            </p>
          )}
        </div>
      )}
      {pane && href != null && (
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={href} target="_blank" rel="noreferrer noopener" className={BTN}>
            Open in SonarCloud
            <ExternalLinkIcon size={11} className="ml-1" />
          </a>
        </div>
      )}
    </Root>
  );
}

function gateWord(s: SonarSnapshot): { word: string; tone: string } | null {
  const g = s.qualityGate;
  if (!g || g.status === 'NONE') return null;
  if (g.status === 'OK') return { word: 'Quality gate passed', tone: 'text-ui-success' };
  if (g.status === 'WARN') return { word: 'Quality gate warning', tone: 'text-ui-warn' };
  return { word: 'Quality gate failed', tone: 'text-ui-danger' };
}

/** ["Coverage 42.1%", "New lines 120"] — SonarCloud's new-code measures, when read. */
function measureParts(s: SonarSnapshot): string[] {
  return (s.qualityGate?.measures ?? []).map(
    (m) => `${sonarMetricLabel(m.metric).replace(/ on new code$/, '')} ${sonarMetricValue(m.metric, m.value)}`,
  );
}

function postLine(s: SonarSnapshot, visible: boolean | null): string | null {
  const p = s.post;
  if (!p) return null;
  if (p.status === 'posting') return 'Posting to GitHub…';
  if (p.status === 'failed') return `Posting failed: ${p.error ?? 'GitHub refused it.'}`;
  const who = p.trigger === 'auto' ? 'Posted automatically' : 'Posted';
  const later = visible === false ? ' It’ll show up here shortly.' : '';
  // A review (since 2026-10-22): threads on the changed lines + a summary. Older rows were one comment.
  if (p.inline != null) {
    const parts: string[] = [];
    if (p.inline.length > 0) parts.push(`${p.inline.length} on the changed lines`);
    parts.push(`${p.summaryCount ?? 0} in the summary${p.truncated ? ' (the rest did not fit)' : ''}`);
    if ((p.alreadyCount ?? 0) > 0) parts.push(`${p.alreadyCount} already there from an earlier commit`);
    return `${who} to GitHub: ${parts.join(', ')}.${later}`;
  }
  const cut = p.truncated ? ` (${p.issueCount} issues fitted in one comment)` : '';
  return `${who} to GitHub${cut}.${later}`;
}

function SonarInfo(): JSX.Element {
  return (
    <InfoButton title="SonarCloud">
      <div className="space-y-2">
        <p>
          Ensemble reads the latest commit’s SonarCloud analysis: open issues, security hotspots to review, the
          quality gate with the files behind a coverage or duplication shortfall, and each rule’s advice on how
          to fix it. Each one is a row of the list.
        </p>
        <p>Only an analysis of this exact commit is used. Until SonarCloud has analysed it, nothing shows.</p>
        <p>The 50 most severe are kept. Review sees them as evidence and Fix can take them on.</p>
        <p>
          “Post SonarCloud findings” adds one review to the PR, once per commit: a comment on each issue that
          sits on a changed line, and a summary with everything else. An issue already commented on for an
          earlier commit is only named in the summary.
        </p>
      </div>
    </InfoButton>
  );
}

interface SonarToolsProps {
  prId: number;
  // The PR's LATEST commit (2026-11-11): a post can only land there, and SonarCloud analyses only it.
  headSha: string | null;
  // The commit the review is of; the line says so when it is not `headSha`.
  reviewedHeadSha?: string | null;
  // Posting rides the local `gh` session.
  canPost: boolean;
}

/**
 * SONARCLOUD IN THE REVIEW LIST'S TOOLS (2026-12-14; it was a section under the list). Its issues are
 * rows of the queue; this draws the rest, in two parts of the tools area:
 *  - `part="actions"`: Refresh, "Post SonarCloud findings" and "Open in SonarCloud", beside Check
 *    threads and Copy all.
 *  - `part="line"`: one quiet line — the gate, the new-code measures, the post state, and the commit
 *    when the review is of an older one.
 * Both read the STORED snapshot (no SonarCloud call on mount) and draw nothing when the workspace has no
 * SonarCloud set up and nothing was ever stored.
 */
export function ClaudeReviewSonarTools({
  prId,
  headSha,
  reviewedHeadSha = null,
  canPost,
}: SonarToolsProps): JSX.Element | null {
  const q = usePrSonar(prId, headSha);
  const refresh = useRefreshPrSonar(prId, headSha);
  const post = usePostPrSonar(prId, headSha);
  // Shared across mounts (and AI Fix): the same "Posting…".
  const posting = useIsMutating({ mutationKey: ['pr-sonar-post', prId, headSha ?? 'head'] }) > 0;
  const refreshing = useIsMutating({ mutationKey: ['pr-sonar-refresh', prId, headSha ?? 'head'] }) > 0;
  // COLLAPSED BY DEFAULT: the outcome always shows; the details and buttons open under it.
  const [open, setOpen] = useState(false);
  const actionsId = useId();
  const data = q.data;
  const snap = data?.snapshot ?? null;
  if (!data || (!data.configured && snap == null)) return null;

  const canPostNow =
    canPost && snap != null && snap.state === 'ok' && snap.post == null && (snap.issues.length > 0 || snap.qualityGate?.status === 'ERROR');
  const dash = snap?.dashboardUrl != null ? safeExternalUrl(snap.dashboardUrl) : null;
  const hasActions = data.configured || canPostNow || dash != null;

  // COLLAPSED: the run's OUTCOME only (the gate, else what was found). Everything else — the measures, the
  // commit note, the posted line and the buttons — opens under the toggle (2026-12-15).
  let outcome: ReactNode = null;
  const details: ReactNode[] = [];
  if (snap == null) outcome = 'not read for this commit yet';
  else if (snap.state !== 'ok') outcome = snap.message ?? 'could not be read';
  else {
    const gate = gateWord(snap);
    const all = sonarGateItems(snap.qualityGate, snap.dashboardUrl).length + snap.issues.length;
    const found = all === 0 ? 'no open issues' : `${all} open ${all === 1 ? 'issue' : 'issues'}`;
    outcome = gate != null ? <span className={gate.tone}>{gate.word}</span> : found;
    details.push(...measureParts(snap));
    if (gate != null && all === 0) details.push(found);
  }
  const posted = snap ? postLine(snap, post.data?.visible ?? null) : null;
  const older = headSha != null && reviewedHeadSha != null && headSha !== reviewedHeadSha;
  if (older) details.unshift(`latest commit, ${headSha!.slice(0, 7)}`);
  const hasMore = hasActions || details.length > 0 || posted != null;
  const label = (
    <span>
      <span className="font-medium text-ui-ink">SonarCloud</span>
      {outcome != null ? ' · ' : ''}
      {outcome}
    </span>
  );
  return (
    <div className="space-y-1.5" data-sonar-line>
      <div className={`flex flex-wrap items-center gap-x-1 ${REVIEW_META}`}>
        {hasMore ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={actionsId}
            onClick={() => setOpen((v) => !v)}
            className="hit -ml-1 inline-flex items-center gap-1 rounded-ui px-1 hover:bg-ui-hover"
            title={open ? 'Hide the SonarCloud details' : 'Show the SonarCloud details'}
            data-sonar-toggle
          >
            <ChevronIcon size={10} dir={open ? 'down' : 'right'} />
            {label}
          </button>
        ) : (
          label
        )}
        <SonarInfo />
      </div>
      {open && hasMore && (
        <div id={actionsId} className="space-y-1.5 pl-4" data-sonar-details>
          {details.length > 0 && (
            <p className={`flex flex-wrap gap-x-1 ${REVIEW_META}`}>
              {/* The separator TRAILS its item, so a wrapped line never starts with one. */}
              {details.map((d, i) => (
                <span key={i} className="whitespace-nowrap">
                  {d}
                  {i < details.length - 1 ? ' ·' : ''}
                </span>
              ))}
            </p>
          )}
          {posted != null && <p className={REVIEW_META}>{posted}</p>}
          {hasActions && (
            <div className="flex flex-wrap items-center gap-2">
              {data.configured && (
                <button type="button" className={BTN} disabled={refreshing} onClick={() => refresh.mutate()} data-sonar-refresh>
                  {refreshing ? 'Reading SonarCloud…' : 'Refresh SonarCloud'}
                </button>
              )}
              {canPostNow && (
                <button type="button" className={BTN} disabled={posting} onClick={() => post.mutate()} data-sonar-post>
                  {posting ? 'Posting…' : 'Post SonarCloud findings'}
                </button>
              )}
              {dash != null && (
                <a href={dash} target="_blank" rel="noreferrer noopener" className={BTN}>
                  Open in SonarCloud
                  <ExternalLinkIcon size={11} className="ml-1" />
                </a>
              )}
            </div>
          )}
        </div>
      )}
      {refresh.isError && <p className="text-meta text-ui-danger">{refresh.error.message}</p>}
      {post.isError && <p className="text-meta text-ui-danger">{post.error.message}</p>}
    </div>
  );
}
