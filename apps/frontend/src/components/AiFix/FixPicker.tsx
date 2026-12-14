import { useId, useMemo, useState, type ReactNode } from 'react';
import {
  criterionDone,
  type AiFixPickerItem,
  type AiFixPickerPreview,
  type AiFixPickerSection,
  type ClaudeFindingSeverity,
  type ClaudeReview,
  type PrDetail,
  type TicketReview,
} from '@pierre-review/shared';
import { useTicketReviews, useTicketReviewsByIds } from '../../hooks/useTicketReview.js';
import {
  alreadyPostedReraiseIds,
  reraisedStatusByFindingId,
  withoutPraise,
} from '../../lib/claudeReviewFollowUp.js';
import { findingAuthorName, reviewByName, threadsByName } from '../../lib/reviewAuthor.js';
import { FindingRow } from '../ClaudeReviewTab.js';
import { FollowUpRow } from '../ClaudeReviewFollowUp.js';
import { ThreadRow } from '../ClaudeReviewThreads.js';
import { CiFailureRow } from '../ClaudeReviewCiFailures.js';
import { SonarIssueRow } from '../ClaudeReviewSonar.js';
import { ConflictIcon, ExternalLinkIcon } from '../Icons.js';
import { CriterionRow, MissingRow } from '../TicketReviewParts.js';
import {
  PICKER_SECTION_LABEL,
  PICKER_SECTION_ORDER,
  budgetCutKeys,
  isPicked,
  pickerItemRef,
  pickerSectionLabel,
  type PickerOverrides,
} from './fixPickerModel.js';

// THE FIX PICKER — what a manual "Fix from review" will hand the fixer, before it starts
// (docs/FRONTEND.md § The AI Fix tab → Choose). ONE ROW PER ITEM, grouped by the server's sections: a tick
// box, the item's group mark (lib/reviewQueue.ts `pickerQueueItem`: Blocker, To fix, Your call), its
// title, "Won't fit" when the budget cuts it, and who raised it. A section heading ticks or clears its
// section and counts its ticks; three presets (All, Blocker and To fix, None) set every tick at once. The
// folds (defaults, ticks, the budget) live in `fixPickerModel.ts`; the run bar is the caller's (`footer`,
// pinned under the list).
//
// ⚠ PICKING A ROW OPENS IT IN THE READING PANE, DRAWN WITH THE CLAUDE REVIEW TAB'S OWN CARD for its kind —
// FindingRow, FollowUpRow, ThreadRow, CiFailureRow, SonarIssueRow, CriterionRow / MissingRow — with
// `actions={false}` and no tick box. Never a copy of a card's markup here: a second copy is a card that
// drifts. The server names the card (`AiFixPickerItem.card`); findings and earlier findings are joined
// against the source review, ticket gaps against Story check's own query. An item whose card data is not
// on hand (still loading, or an older server) draws its label, place and one line.
//
// SAME ISSUE (`preview.sameIssueSets`, the server's fold of the source review's links): a set is ONE row,
// in its lead's section, with a quiet "+2 same". Its tick box ticks or clears EVERY member (the start
// still names every member's key, so each keeps its own line in the report); some ticked reads as
// indeterminate. The pane lists the others under "Same issue". Counts stay counts of ITEMS.

export {
  PICKER_SECTION_LABEL,
  PICKER_SECTION_ORDER,
  budgetCutKeys,
  isPicked,
  pickedKeys,
  type PickerOverrides,
} from './fixPickerModel.js';
import { CheckboxBox } from '../ui/FormControls.js';
import { DESKTOP_QUERY, QueueRow, cx, FOCUS_RING } from '../ui/index.js';
import {
  PICKER_PRESET_LABEL,
  foldSameIssue,
  pickerPresetOverrides,
  pickerQueueItem,
  QUEUE_SOURCE_LABEL,
  sameIssueCountLabel,
  type PickerPreset,
  type QueueItem,
  type QueueSet,
} from '../../lib/reviewQueue.js';
import { SameIssueList } from '../ClaudeReviewQueue.js';
import { reviewAnchorsForKey, useOpenInReview } from './FixReport.js';
import { pickerRowTitle } from '../../lib/aiFixView.js';

const SEVERITY_LABEL: Record<ClaudeFindingSeverity, string> = {
  blocker: 'Blocker',
  warning: 'Warning',
  nit: 'Nit',
  question: 'Question',
  praise: 'Praise',
};
const NO_PATHS: ReadonlySet<string> = new Set();
const PRESETS: readonly PickerPreset[] = ['all', 'blocker_and_to_fix', 'none'];

function where(path: string | null, line: number | null): string | null {
  if (!path) return null;
  return line != null ? `${path}:${line}` : path;
}

/** The fallback when an item's card data is not on hand: the label, its place and one line. */
function PlainItem({ item }: { item: AiFixPickerItem }): JSX.Element {
  const loc = where(item.path, item.line);
  return (
    <div className="rounded-ui border border-ui-line px-2.5 py-2 text-meta">
      <div className="flex flex-wrap items-center gap-1.5">
        {item.severity && item.severity !== 'praise' && (
          <span className="rounded-ui bg-ui-raise px-1 py-px font-medium text-ui-ink">{SEVERITY_LABEL[item.severity]}</span>
        )}
        {item.section === 'conflicts' && <ConflictIcon size={12} className="shrink-0 text-ui-mute" />}
        <span className="break-words text-body text-ui-ink">{item.label}</span>
      </div>
      {(loc || item.detail) && (
        <p className="mt-0.5 break-words text-ui-mute">
          {loc && <span className="font-mono">{loc}</span>}
          {loc && item.detail ? ' · ' : ''}
          {item.detail}
        </p>
      )}
    </div>
  );
}

export function FixPicker({
  preview,
  overrides,
  onChange,
  disabled,
  pr,
  review,
  footer,
}: {
  preview: AiFixPickerPreview;
  overrides: PickerOverrides;
  onChange: (next: PickerOverrides) => void;
  disabled?: boolean;
  pr: PrDetail;
  // The review the preview was built from (`preview.sourceReviewId`). null while it loads: the
  // finding cards draw as plain items until then.
  review: ClaudeReview | null;
  /** The run bar (model, Plan first, Push when done, Start fix), pinned under the list. */
  footer?: ReactNode;
}): JSX.Element {
  const cut = budgetCutKeys(preview, overrides);
  const bySection = new Map<AiFixPickerSection, AiFixPickerItem[]>();
  for (const i of preview.items) {
    const list = bySection.get(i.section) ?? [];
    list.push(i);
    bySection.set(i.section, list);
  }
  const setKeys = (keys: string[], on: boolean): void => {
    const next = { ...overrides };
    for (const k of keys) next[k] = on;
    onChange(next);
  };
  const [picked, setPicked] = useState<string | null>(null);
  const paneId = useId();
  const openInReview = useOpenInReview(pr);

  // The source review, as the Claude Review tab shows it: praise hidden, and the two re-raise chips
  // worked out by the same helpers.
  const source = review != null && review.id === preview.sourceReviewId ? review : null;
  // Who wrote the source review: its provider, or "Claude + Codex" for a pair (each finding names
  // the half that raised it; the threads, the one half that judged them) — lib/reviewAuthor.ts.
  const by = reviewByName(review);
  const threadsBy = threadsByName(review);
  const shown = useMemo(() => (source != null ? withoutPraise(source) : null), [source]);
  const findingsById = useMemo(() => new Map((shown?.findings ?? []).map((f) => [f.id, f])), [shown]);
  const followUpById = useMemo(
    () => new Map((shown?.followUp?.items ?? []).map((it) => [it.priorFindingId, it])),
    [shown],
  );
  const priorStatusById = useMemo(() => (shown != null ? reraisedStatusByFindingId(shown) : new Map()), [shown]);
  const alreadyPostedIds = useMemo(() => (shown != null ? alreadyPostedReraiseIds(shown) : new Set<number>()), [shown]);

  // Ticket gaps: Story check's own query (same key, so usually already cached). That query carries
  // each ticket's LATEST run of any status, while the items come from the latest SUCCEEDED one — so
  // while a newer run is queued, running or failed, the item's own run is fetched by id.
  const storyRunIds = useMemo(() => {
    const ids = new Set<number>();
    for (const i of preview.items) if (i.card?.kind === 'story') ids.add(i.card.ticketReviewId);
    return [...ids].sort((a, b) => a - b);
  }, [preview.items]);
  const tickets = useTicketReviews(pr.id, storyRunIds.length > 0);
  const latestRuns = useMemo(() => {
    const m = new Map<number, TicketReview>();
    for (const t of tickets.data?.tickets ?? []) if (t.review != null) m.set(t.review.id, t.review);
    return m;
  }, [tickets.data]);
  // Only once the per-PR list has answered, so the common case costs no extra request.
  const missingRunIds = useMemo(
    () => (tickets.data == null ? [] : storyRunIds.filter((id) => !latestRuns.has(id))),
    [tickets.data, storyRunIds, latestRuns],
  );
  const fetchedRuns = useTicketReviewsByIds(missingRunIds);
  const ticketRuns = useMemo(() => {
    const m = new Map(latestRuns);
    for (const r of fetchedRuns) m.set(r.id, r);
    return m;
  }, [latestRuns, fetchedRuns]);

  // The rows: one per same-issue set, in its lead's section (`foldSameIssue` picks the lead).
  const rowsBySection = useMemo(() => {
    const ordered = PICKER_SECTION_ORDER.filter((s) => bySection.has(s)).flatMap((s) => bySection.get(s)!);
    const byKey = new Map(ordered.map((i) => [i.key, i]));
    const rows: Array<QueueItem & { item: AiFixPickerItem }> = ordered.map((i) => ({ ...pickerQueueItem(i), item: i }));
    const edges = (preview.sameIssueSets ?? []).flatMap((set) => set.slice(1).map((k) => [set[0]!, k] as const));
    const out = new Map<AiFixPickerSection, Array<QueueSet<QueueItem & { item: AiFixPickerItem }>>>();
    for (const set of foldSameIssue(rows, edges)) {
      const section = byKey.get(set.lead.id)!.section;
      out.set(section, [...(out.get(section) ?? []), set]);
    }
    return out;
    // `bySection` is rebuilt from `preview.items` every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview.items, preview.sameIssueSets]);

  if (preview.items.length === 0) {
    return <p className="text-meta text-ui-mute">The review found nothing to fix.</p>;
  }

  const headSha = source?.headSha ?? pr.headSha;
  const sections = PICKER_SECTION_ORDER.filter((s) => (rowsBySection.get(s)?.length ?? 0) > 0);
  const allSets = sections.flatMap((s) => rowsBySection.get(s)!);
  const selectedSet = allSets.find((set) => set.members.some((m) => m.id === picked)) ?? allSets[0]!;
  // The item the pane shows: the picked one (a row's lead, or a member picked from "Same issue").
  const selected = selectedSet.members.find((m) => m.id === picked)?.item ?? selectedSet.lead.item;
  const tickedCount = preview.items.filter((i) => isPicked(i, overrides)).length;
  const presetCount = (p: PickerPreset): number =>
    Object.values(pickerPresetOverrides(preview.items, p, preview.sameIssueSets ?? [])).filter(Boolean).length;

  // The open item's card: the Claude Review tab's own, with no buttons and no tick box.
  const renderCard = (item: AiFixPickerItem): JSX.Element => {
    const card = item.card;
    switch (card?.kind) {
      case 'finding': {
        const f = findingsById.get(card.findingId);
        if (f == null) break;
        return (
          <FindingRow
            authorName={findingAuthorName(review, f)}
            key={item.key}
            prId={pr.id}
            finding={f}
            editable={false}
            prUrl={pr.githubUrl}
            repoFullName={pr.repoFullName}
            headSha={headSha}
            posting={false}
            postError={null}
            inChangeset={f.fileInDiff}
            priorStatus={priorStatusById.get(f.id)}
            alreadyPosted={alreadyPostedIds.has(f.id)}
            actions={false}
            docReferences={source?.docReferences ?? null}
          />
        );
      }
      case 'earlier_finding': {
        const it = followUpById.get(card.priorFindingId);
        if (it == null) break;
        return (
          <FollowUpRow
            key={item.key}
            item={it}
            muted={false}
            findingsById={findingsById}
            headMoved={shown?.followUp?.headMoved ?? false}
            changedPaths={NO_PATHS}
            actions={false}
            by={by}
          />
        );
      }
      case 'thread':
        return (
          <ThreadRow
            key={item.key}
            t={card.assessment}
            muted={false}
            actions={false}
            notCheckedNote={card.inReview ? undefined : `${threadsBy} didn’t check this one.`}
            by={threadsBy}
          />
        );
      case 'ci':
        return <CiFailureRow key={item.key} f={card.item} suggestion={card.item.suggestion} changedPaths={NO_PATHS} />;
      case 'sonar':
        return <SonarIssueRow key={item.key} issue={card.issue} />;
      case 'story': {
        const run = ticketRuns.get(card.ticketReviewId);
        const ti = run?.items.find((x) => x.id === card.itemId);
        if (run == null || ti == null) break;
        const ctx = { review: run, viewedPrId: pr.id, changedPaths: NO_PATHS, actions: false };
        if (ti.status === 'missing') return <MissingRow key={item.key} item={ti} {...ctx} />;
        const c = run.assessment?.criteria.find((x) => x.ref === ti.ref);
        if (c == null || criterionDone(c.status)) break;
        return <CriterionRow key={item.key} c={c} item={ti} {...ctx} />;
      }
      default:
        break;
    }
    return <PlainItem key={item.key} item={item} />;
  };

  // A finding, an earlier finding, a thread, a SonarCloud or CI item lives in the AI Review tab too.
  const inReview = preview.sourceReviewId != null && /^(finding|thread|sonar|ci):/.test(selected.key);
  const selItem = pickerQueueItem(selected, { wontFit: isPicked(selected, overrides) && cut.has(selected.key) });

  const list = (
    <div className="min-w-0">
      <div className="max-h-[min(60vh,34rem)] overflow-y-auto overscroll-contain rounded-ui bg-ui-surface py-1 max-lg:max-h-none">
        {sections.map((section) => {
          const sets = rowsBySection.get(section)!;
          // Every item of the section's rows (a set's members may come from other sections).
          const items = sets.flatMap((set) => set.members.map((m) => m.item));
          const on = items.filter((i) => isPicked(i, overrides)).length;
          const all = on === items.length;
          const label = pickerSectionLabel(section, by);
          return (
            <section key={section} aria-label={label} className="py-1">
              <div className="flex min-h-7 items-center gap-2 px-3 text-meta touch:min-h-10">
                <label className="flex cursor-pointer items-center gap-2 touch:min-h-10">
                  <CheckboxBox
                    checked={all}
                    ref={(el) => {
                      if (el) el.indeterminate = on > 0 && !all;
                    }}
                    disabled={disabled}
                    onChange={() => setKeys(items.map((i) => i.key), !all)}
                    aria-label={`${all ? 'Clear' : 'Tick'} every item in ${label}`}
                  />
                  <h4 className="font-semibold text-ui-ink">{label}</h4>
                </label>
                <span className="text-ui-mute">
                  {on} of {items.length}
                </span>
              </div>
              <ul className="m-0 list-none p-0">
                {sets.map((set) => {
                  const item = set.lead.item;
                  const memberItems = set.members.map((m) => m.item);
                  const onCount = memberItems.filter((i) => isPicked(i, overrides)).length;
                  const isOn = onCount === memberItems.length;
                  const anyOn = onCount > 0;
                  const q = {
                    ...pickerQueueItem(item, { wontFit: memberItems.some((i) => isPicked(i, overrides) && cut.has(i.key)) }),
                    title: pickerRowTitle(item),
                  };
                  return (
                    <li key={item.key}>
                      <QueueRow
                        item={q}
                        refLabel={pickerItemRef(item.key) ?? undefined}
                        sameLabel={sameIssueCountLabel(set)}
                        selected={set === selectedSet}
                        dim={!anyOn}
                        onSelect={() => {
                          setPicked(item.key);
                          // Stacked (below lg): bring the opened item into view under the list.
                          if (!window.matchMedia?.(DESKTOP_QUERY).matches) {
                            requestAnimationFrame(() => document.getElementById(paneId)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
                          }
                        }}
                        className="pl-6"
                        lead={
                          // A label of its own, 40 × 40 on touch: the bare 16px box was the whole target.
                          <label className="flex cursor-pointer items-center touch:-my-1 touch:min-h-10 touch:min-w-10 touch:justify-center">
                            <CheckboxBox
                              checked={isOn}
                              ref={(el) => {
                                if (el) el.indeterminate = anyOn && !isOn;
                              }}
                              disabled={disabled}
                              // A set ticks or clears every member.
                              onChange={() => setKeys(memberItems.map((i) => i.key), !isOn)}
                              aria-label={`Include in the fix: ${item.label}`}
                            />
                          </label>
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {cut.size > 0 && (
        <p className="mt-1.5 text-meta text-ui-warn">
          {cut.size} ticked {cut.size === 1 ? 'item does' : 'items do'} not fit in one fix and will be left out.
          Untick something to make room.
        </p>
      )}
    </div>
  );

  const pane = (
    <section id={paneId} aria-label="The picked item" data-testid="fix-picker-pane" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ui-mute">
        <span>
          {QUEUE_SOURCE_LABEL[selItem.source]} · {pickerSectionLabel(selected.section, by)}
        </span>
        {selItem.mark === 'wont_fit' && <span className="text-ui-warn">Won’t fit</span>}
        {inReview && (
          <button
            type="button"
            className={cx('hit ml-auto inline-flex items-center gap-1 font-medium text-ui-accent hover:underline', FOCUS_RING)}
            onClick={() => openInReview(reviewAnchorsForKey(selected.key))}
          >
            Open in AI Review
            <ExternalLinkIcon size={11} />
          </button>
        )}
      </div>
      {selectedSet.members.length > 1 && (
        <SameIssueList
          members={selectedSet.members.filter((m) => m.id !== selected.key).map((m) => ({ ...m, title: pickerRowTitle(m.item) }))}
          onShow={(key) => setPicked(key)}
        />
      )}
      {renderCard(selected)}
    </section>
  );

  return (
    <div data-testid="fix-picker" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-body font-semibold text-ui-ink">
          Choose what to fix · <span className="font-normal text-ui-mute">{tickedCount} of {preview.items.length} ticked</span>
        </h4>
        <div role="group" aria-label="Tick a set" className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              disabled={disabled}
              data-preset={p}
              className={cx(
                'hit inline-flex h-7 items-center gap-1.5 rounded-ui bg-ui-raise px-2.5 text-meta text-ui-ink hover:bg-ui-hover disabled:opacity-50 touch:h-10',
                FOCUS_RING,
              )}
              onClick={() => onChange(pickerPresetOverrides(preview.items, p, preview.sameIssueSets ?? []))}
            >
              {PICKER_PRESET_LABEL[p]}
              {p !== 'none' && <span className="text-ui-mute">{presetCount(p)}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {list}
          {footer}
        </div>
        {pane}
      </div>
    </div>
  );
}
