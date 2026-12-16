// THE STORY VIEW'S LEDGER (docs/FRONTEND.md § The story view → The ledger): the main column's lists.
//
//   "Acceptance criteria"  one row per criterion — state mark, ref, text, state word. A row opens on how
//                          the code meets it (the criteria map's lines for THAT criterion, its files, the
//                          evidence and the PRs that do it — the old "How the code meets each criterion"
//                          section, now per criterion), and for a criterion not done the check's reason.
//                          Rows not done start OPEN. A criterion with nothing more to say is not a button
//                          (no empty block). "Can't tell" offers "Ask how to test" (the story chat's box gets
//                          the question; the reader presses Ask) and "Confirm by hand" (the reader's own
//                          statement, stored on this machine: its own person mark, its own word "Confirmed by
//                          hand", who and when, and "Withdraw"; shared `foldCriterionConfirmations` decides
//                          where it still applies — a criterion the check proves Met hides it, one it says Not
//                          met keeps the check's mark and word and says both).
//                          With no check yet, the sprint brief's numbered criteria (no state).
//   "Also asked for"       the check's "Asked for outside the criteria" items, and every ticket comment
//                          written after the check as a "Not checked" row (a click shows it in the side
//                          column's Ticket tab). ⓘ keeps the explanation.
//   "Not asked for"        the check's not-asked-for list, as before.
//   then what the check says about itself (`TicketCheckNotes`).
//
// No request of its own: the run is the view's, the comments the view's story read. Model text is PLAIN
// TEXT through `PrRefText` (the view wraps this in its ReviewPrRefsProvider).
import { useId, useMemo, useState } from 'react';
import {
  STORY_MISSING_EXPLAINER,
  criteriaMap,
  criterionOutsideWords,
  criterionOffersHandConfirm,
  criterionTextOnly,
  type CriteriaMapLink,
  type CriterionHandFold,
  type CriterionHandMark,
  type SprintBrief,
  type StoryDocsCriterionItem,
  type TicketComment,
  type TicketCriterion,
  type TicketReview,
  type TicketReviewItem,
  type TicketReviewMember,
} from '@pierre-review/shared';
import {
  CRITERION_STATE_WORD,
  HAND_CONFIRMED_WORD,
  commentTitle,
  handMarkWords,
  criterionAsksHowToTest,
  criterionIsDone,
  criterionStartsOpen,
  howToTestQuestion,
} from '../../lib/storyLedger.js';
import { expectedInLabel, itemsByRef, memberLabel, metByWords, missingItems, noPrYetLabel, postedLabel, showTicketComment } from '../../lib/ticketReview.js';
import { formatDate, relativeTime, dateTime } from '../../lib/ui.js';
import { ChevronIcon, MergeIcon, PullRequestIcon } from '../Icons.js';
import { InfoButton } from '../InfoModal.js';
import { InlineMarkdown } from '../InlineMarkdown.js';
import { MemberPrLink, PrRefText } from '../ReviewPrRefs.js';
import { useOpenMemberFile } from '../ClaudeReviewDiagrams.js';
import { StoryDocsCriterionDetail } from '../Activity/StoryDocsAlignment.js';
import { EvidenceRef, NotRequestedList, TicketCheckNotes, criterionDoneIn } from '../TicketReviewParts.js';
import { CriterionMark, CRITERION_WORD_INK, HandMark } from './CriterionMark.js';

const MUTED = 'text-ui-mute';
const NO_PATHS: ReadonlySet<string> = new Set();
/** Brief criteria listed before "Show all" (real stories itemise up to ~35). */
const CRITERIA_SHOWN = 10;
const ASK_BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-accent-fill px-2.5 text-meta font-semibold text-ui-on-accent hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent focus-visible:ring-offset-1 touch:h-10 touch:px-3';
const SECOND_BTN =
  'inline-flex h-7 items-center whitespace-nowrap rounded-ui bg-ui-raise px-2.5 text-meta font-medium text-ui-ink hover:bg-ui-hover disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent focus-visible:ring-offset-1 touch:h-10 touch:px-3';
const LINK_BTN = 'hit text-meta text-ui-ink underline decoration-dotted underline-offset-2 hover:text-ui-accent disabled:opacity-60';
/** "Confirmed by hand" on this run's criteria: the fold and the view's two writes (the ledger reads nothing). */
export interface CriteriaHand {
  fold: CriterionHandFold;
  confirm: (ref: string) => void;
  withdraw: (confirmationId: number) => void;
  /** The ref a confirm is saving for / the confirmation a withdraw is pending for. */
  confirmingRef: string | null;
  withdrawingId: number | null;
  /** The ref whose last write failed. */
  failedRef: string | null;
}

const BOX = 'divide-y divide-ui-line overflow-hidden rounded-ui bg-ui-surface';
const ROW_RULE = '';

export function LedgerHeading({ id, title, count, info, trailing }: { id: string; title: string; count?: number; info?: JSX.Element; trailing?: JSX.Element | null }): JSX.Element {
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
      <h3 id={id} className="text-title font-semibold text-ui-ink">
        {title}
      </h3>
      {count != null && (
        <span className="rounded-ui bg-ui-raise px-1.5 text-meta tabular-nums text-ui-mute" aria-label={`${count}`}>
          {count}
        </span>
      )}
      {info}
      {trailing != null && <span className="ml-auto flex flex-wrap items-center gap-2">{trailing}</span>}
    </div>
  );
}

// ---- acceptance criteria (the check) ----

export function CriteriaLedger({
  review,
  docsItems,
  onAsk,
  hand = null,
}: {
  review: TicketReview;
  /** The docs check's notes by criterion number, only when written against this list. */
  docsItems: ReadonlyMap<number, StoryDocsCriterionItem>;
  /** "Ask how to test" → the story chat; null where the chat is not offered (no AI). */
  onAsk: ((question: string) => void) | null;
  /** "Confirmed by hand": the fold of this run's criteria and its writes; null while not loaded (nothing is offered). */
  hand?: CriteriaHand | null;
}): JSX.Element | null {
  const headingId = useId();
  const a = review.assessment;
  const map = useMemo(() => criteriaMap(a?.criteria ?? [], review.members), [a, review.members]);
  const linksByRef = useMemo(() => new Map(map.rows.map((r) => [r.ref, r.links])), [map]);
  const byRef = useMemo(() => itemsByRef(review.items), [review.items]);
  const unmatched = map.prs.filter((p) => p.unmatched.length > 0);
  // A PR pushed since its description was written has none at its current commit: named, never dropped.
  const noCard = map.prs.filter((p) => !p.hasCard);
  if (a == null || a.criteria.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="space-y-2" data-testid="story-criteria">
      <LedgerHeading
        id={headingId}
        title="Acceptance criteria"
        info={
          <InfoButton title="Acceptance criteria">
            <p>The AI story check reads the ticket against every pull request on it and says, for each criterion, whether the code meets it.</p>
            <p>It works the criteria out from the whole ticket on every check: the title, the description and any criteria section, each requirement once.</p>
            <p>Open a criterion to see how the code meets it: the pull requests that do it, their files, and the words of each pull request’s description at its current commit. AI writes those descriptions, so check them before relying on them.</p>
            <p>“Can’t tell” means the code alone cannot show it. Ask the story chat how to test it, or check it yourself and confirm it by hand.</p>
            <p>“Confirmed by hand” is your own statement, not something the code proved: it has its own mark and its own count, and no count of met criteria includes it.</p>
          </InfoButton>
        }
      />
      <ol className={BOX} aria-labelledby={headingId}>
        {a.criteria.map((c, i) => (
          <CriterionLedgerRow
            key={c.ref}
            c={c}
            review={review}
            item={byRef.get(c.ref)}
            links={linksByRef.get(c.ref) ?? []}
            docs={docsItems.get(i + 1)}
            onAsk={onAsk}
            hand={hand != null ? (hand.fold.byRef.get(c.ref) ?? null) : undefined}
            actions={hand}
          />
        ))}
      </ol>
      {noCard.length > 0 && (
        <p className={`px-1 text-meta ${MUTED}`} data-testid="criteria-no-card">
          No description at {noCard.length === 1 ? 'its' : 'their'} current commit:{' '}
          {noCard.map((p, i) => {
            const m = review.members.find((x) => x.prId === p.prId);
            return (
              <span key={p.prId} data-map-pr={p.prId}>
                {i > 0 && ', '}
                {m != null ? <MemberPrLink member={{ repo: m.repo, number: m.number, label: memberLabel(m) }} /> : `${p.repo}#${p.number}`}
              </span>
            );
          })}
          .
        </p>
      )}
      {unmatched.length > 0 && <UnmatchedLines prs={unmatched.map((p) => ({ prId: p.prId, label: p.label ?? `${p.repo}#${p.number}`, lines: p.unmatched }))} />}
    </section>
  );
}

function CriterionLedgerRow({
  c,
  review,
  item,
  links,
  docs,
  onAsk,
  hand,
  actions,
}: {
  c: TicketCriterion;
  review: TicketReview;
  item: TicketReviewItem | undefined;
  links: readonly CriteriaMapLink[];
  docs: StoryDocsCriterionItem | undefined;
  onAsk: ((question: string) => void) | null;
  /** This criterion's hand mark; null = none; undefined = the confirmations are not loaded (offer nothing). */
  hand: CriterionHandMark | null | undefined;
  actions: CriteriaHand | null;
}): JSX.Element {
  const [open, setOpen] = useState(() => criterionStartsOpen(c.status));
  const detailId = useId();
  const [refsOpen, setRefsOpen] = useState(false);
  const refsId = useId();
  const done = criterionIsDone(c.status);
  const text = criterionTextOnly(c.text, c.ref);
  const doneIn = criterionDoneIn(c, review.members);
  const belongs = done ? null : expectedInLabel(c.expectedIn, review.members);
  const outside = c.status === 'met' && c.outside != null ? criterionOutsideWords(c.outside) : null;
  const cite = c.status === 'met_outside_code' ? metByWords(c.metBy, formatDate) : null;
  const explanation = c.explanation != null && c.explanation !== '' ? c.explanation : null;
  const posted = item != null ? postedLabel(item, review.members, -1) : null;
  const askable = onAsk != null && criterionAsksHowToTest(c.status);
  // A proven criterion hides the hand mark: the proof wins.
  const shownHand = hand != null && hand.relation !== 'proven' ? hand : null;
  const handHere = shownHand?.relation === 'confirmed';
  const confirmable = hand === null && actions != null && criterionOffersHandConfirm(c.status);
  // Evidence the map's lines do not already name (a link names its PR and files).
  const linked = new Set(links.map((l) => l.prId));
  const evidence = c.evidence.filter((ev) => ev.prId == null || !linked.has(ev.prId));
  const hasDetail =
    explanation != null ||
    doneIn.length > 0 ||
    belongs != null ||
    cite != null ||
    links.length > 0 ||
    evidence.length > 0 ||
    docs != null ||
    posted != null ||
    askable ||
    confirmable ||
    shownHand != null;
  const line = (
    <>
      {handHere ? <HandMark decorative /> : <CriterionMark status={c.status} decorative />}
      <span className={`w-9 shrink-0 pt-0.5 font-mono text-meta ${MUTED}`}>{c.ref}</span>
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-body text-ui-ink ${done ? '' : 'font-semibold'}`}>{text}</span>
        {/* Met only by code outside the ticket: labelled apart, on the row itself (never behind the opener). */}
        {outside != null && (
          <span className={`block text-meta ${MUTED}`} data-testid="criterion-outside">
            {outside}
          </span>
        )}
      </span>
      {handHere ? (
        <span className="shrink-0 pt-0.5 text-meta text-ui-accent">{HAND_CONFIRMED_WORD}</span>
      ) : (
        <span className={`shrink-0 pt-0.5 text-meta ${CRITERION_WORD_INK[c.status]}`}>{CRITERION_STATE_WORD[c.status]}</span>
      )}
    </>
  );
  return (
    <li className={ROW_RULE} data-ledger-criterion={c.ref}>
      {hasDetail ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-accent touch:min-h-11"
        >
          {line}
          <ChevronIcon dir={open ? 'down' : 'right'} size={12} className={`mt-1 shrink-0 ${MUTED}`} />
        </button>
      ) : (
        <div className="flex items-start gap-3 px-3 py-2.5 pr-[2.05rem]">{line}</div>
      )}
      {hasDetail && open && (
        <div id={detailId} className="space-y-2 pb-3 pl-[5.25rem] pr-3 text-body max-sm:pl-3" data-testid="criterion-detail">
          {explanation != null && (
            <p className="break-words text-ui-ink">
              <PrRefText text={explanation} />
            </p>
          )}
          {cite != null && c.metBy != null && (
            <p className={`text-meta ${MUTED}`}>
              From the ticket:{' '}
              <button
                type="button"
                className="hit underline decoration-dotted underline-offset-2 hover:text-ui-ink"
                title="Show this comment in the ticket's comments"
                onClick={() => showTicketComment(c.metBy!.commentId)}
              >
                {cite}
              </button>
            </p>
          )}
          {/* THE CODE REFERENCES fold (2026-12-15): the summary above stays, the per-PR lines open on demand. */}
          {(links.length > 0 || evidence.length > 0) && (
            <button
              type="button"
              aria-expanded={refsOpen}
              aria-controls={refsId}
              onClick={() => setRefsOpen((v) => !v)}
              className="hit inline-flex items-center gap-1 rounded-ui px-1 text-meta font-medium text-ui-ink hover:bg-ui-hover"
              data-testid="criterion-refs-toggle"
            >
              <ChevronIcon dir={refsOpen ? 'down' : 'right'} size={10} />
              Where in the code
            </button>
          )}
          {refsOpen && (links.length > 0 || evidence.length > 0) && (
            <div id={refsId} className="space-y-2 pl-4" data-testid="criterion-refs">
              {links.length > 0 && (
                <ul className="space-y-1.5" aria-label={`How the code meets ${c.ref}`}>
                  {links.map((l) => (
                    <MapLine key={l.prId} link={l} member={review.members.find((m) => m.prId === l.prId)} />
                  ))}
                </ul>
              )}
              {evidence.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                  {evidence.map((ev, i) => (
                    <EvidenceRef key={i} ev={ev} viewedPrId={null} members={review.members} changedPaths={NO_PATHS} />
                  ))}
                </div>
              )}
            </div>
          )}
          {(doneIn.length > 0 || belongs != null) && (
            <p className={`text-meta ${MUTED}`}>
              {doneIn.length > 0 && (
                <>
                  Done in{' '}
                  {doneIn.map((m, i) => (
                    <span key={m.prId}>
                      {i > 0 && ', '}
                      <MemberPrLink member={{ repo: m.repo, number: m.number, label: memberLabel(m) }} />
                    </span>
                  ))}
                </>
              )}
              {doneIn.length > 0 && belongs != null && ' · '}
              {belongs != null && <PrRefText text={belongs} />}
            </p>
          )}
          {docs != null && <StoryDocsCriterionDetail item={docs} />}
          {posted != null && (
            <p className={`text-meta ${MUTED}`}>
              <PrRefText text={posted} />
            </p>
          )}
          {shownHand != null && actions != null && <HandLine mark={shownHand} actions={actions} status={c.status} />}
          {(askable || confirmable) && (
            <div className="flex flex-wrap items-center gap-2">
              {askable && (
                <button type="button" className={ASK_BTN} onClick={() => onAsk!(howToTestQuestion(c.ref, text))}>
                  Ask how to test
                </button>
              )}
              {confirmable && <ConfirmByHand actions={actions!} cref={c.ref} />}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

const LOCAL_ONLY = 'It is saved on this computer only: nothing is written to the tracker or GitHub.';

/** "Confirm by hand" on a "Can't tell" criterion (the server re-checks that it is one). */
function ConfirmByHand({ actions, cref }: { actions: CriteriaHand; cref: string }): JSX.Element {
  const saving = actions.confirmingRef === cref;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button
        type="button"
        className={SECOND_BTN}
        disabled={saving}
        onClick={() => actions.confirm(cref)}
        title="Record that you checked this yourself"
        data-testid="criterion-confirm-by-hand"
      >
        {saving ? 'Saving…' : 'Confirm by hand'}
      </button>
      <InfoButton title="Confirm by hand">
        <p>{LOCAL_ONLY}</p>
      </InfoButton>
      {actions.failedRef === cref && <span className="text-meta text-ui-danger">Could not save.</span>}
    </span>
  );
}

/** The hand mark's line: who and when, the check's verdict beside a disputed one, and "Withdraw". */
function HandLine({ mark, actions, status }: { mark: CriterionHandMark; actions: CriteriaHand; status: TicketCriterion['status'] }): JSX.Element {
  const pending = actions.withdrawingId === mark.confirmation.id;
  const words = handMarkWords(mark, status);
  const at = mark.confirmation.confirmedAt;
  return (
    // ONE flowing paragraph (not a flex row): the ⓘ and "Withdraw" sit at the end of the sentence's last line
    // instead of wrapping onto a line of their own.
    <p className={`text-meta ${MUTED}`} data-testid="criterion-hand-line">
      {mark.relation === 'disputed' && <HandMark className="mr-2 align-middle" />}
      {words.lead},{' '}
      <time dateTime={at} title={dateTime(at)}>
        {relativeTime(at)}
      </time>
      .{words.check != null && ` ${words.check}`}{' '}
      <span className="inline-flex items-center gap-2 whitespace-nowrap align-middle">
        <InfoButton title={HAND_CONFIRMED_WORD}>
          <p>{LOCAL_ONLY}</p>
        </InfoButton>
        <button
          type="button"
          className={LINK_BTN}
          disabled={pending}
          onClick={() => actions.withdraw(mark.confirmation.id)}
          data-testid="criterion-withdraw-hand"
        >
          {pending ? 'Withdrawing…' : 'Withdraw'}
        </button>
        {actions.failedRef === mark.ref && <span className="text-ui-danger">Could not withdraw.</span>}
      </span>
    </p>
  );
}

/** One pull request's words on how it meets the criterion, and its files (each opens that PR's Changes). */
function MapLine({ link, member }: { link: CriteriaMapLink; member: TicketReviewMember | undefined }): JSX.Element {
  const openMember = useOpenMemberFile();
  const label = member != null ? memberLabel(member) : `#${link.prId}`;
  const merged = member?.state === 'merged';
  return (
    <li className="min-w-0" data-map-link={link.prId}>
      <div className="flex min-w-0 items-start gap-1.5">
        <span className={`mt-0.5 shrink-0 ${MUTED}`} title={merged ? 'Merged' : 'Open'}>
          {merged ? <MergeIcon size={12} aria-label="Merged" /> : <PullRequestIcon size={12} aria-label="Open" />}
        </span>
        <span className="min-w-0 break-words text-ui-ink">
          <span className="font-mono text-meta">
            {member != null ? <MemberPrLink member={{ repo: member.repo, number: member.number, label }} /> : label}
          </span>{' '}
          {link.how !== '' && <PrRefText text={link.how} />}
        </span>
      </div>
      {link.files.length > 0 && (
        <ul className="ml-[1.125rem] mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5" aria-label={`Files in ${label}`}>
          {link.files.map((f) => (
            <li key={f} className="min-w-0">
              {member != null ? (
                <button
                  type="button"
                  className="hit max-w-full text-left font-mono text-meta text-ui-ink underline decoration-dotted underline-offset-2 [overflow-wrap:anywhere] hover:text-ui-accent"
                  title={`Open ${f} in ${label}'s Changes tab`}
                  onClick={() =>
                    openMember(
                      { prId: member.prId, repo: member.repo, number: member.number, title: member.title ?? '', state: member.state, headSha: member.headSha },
                      f,
                      true,
                    )
                  }
                >
                  {f}
                </button>
              ) : (
                <span className="font-mono text-meta text-ui-ink [overflow-wrap:anywhere]">{f}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Description lines that name no criterion of this check, per pull request (collapsed). */
function UnmatchedLines({ prs }: { prs: ReadonlyArray<{ prId: number; label: string; lines: ReadonlyArray<{ criterion: string; how: string }> }> }): JSX.Element {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const n = prs.reduce((s, p) => s + p.lines.length, 0);
  return (
    <div className="px-1 text-meta">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className={`hit inline-flex items-center gap-1 ${MUTED} hover:text-ui-ink touch:min-h-10`}
      >
        <ChevronIcon dir={open ? 'down' : 'right'} size={12} />
        {`Not matched to a criterion (${n})`}
      </button>
      {open && (
        <ul id={listId} className="mt-1 space-y-1.5">
          {prs.map((p) => (
            <li key={p.prId}>
              <span className="font-mono text-ui-ink">
                <PrRefText text={p.label} />
              </span>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-ui-ink">
                {p.lines.map((u, i) => (
                  <li key={i} className="break-words">
                    <PrRefText text={u.how !== '' ? `${u.criterion}: ${u.how}` : u.criterion} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- acceptance criteria (no check yet: the sprint brief) ----

export function BriefCriteriaLedger({
  brief,
  docsItems,
}: {
  brief: SprintBrief;
  docsItems: ReadonlyMap<number, StoryDocsCriterionItem>;
}): JSX.Element {
  const headingId = useId();
  const [all, setAll] = useState(false);
  // Collapsed, a row past CRITERIA_SHOWN still shows when it carries a docs note.
  const shown = all ? brief.criteria : brief.criteria.filter((c, i) => i < CRITERIA_SHOWN || docsItems.has(c.n));
  return (
    <section aria-labelledby={headingId} className="space-y-2" data-testid="story-brief">
      <LedgerHeading
        id={headingId}
        title="Acceptance criteria"
        info={
          <InfoButton title="Acceptance criteria">
            <p>AI reads the ticket and lists its acceptance criteria, one sentence each. When the ticket lists none, they are worked out from the description.</p>
            <p>Nothing has checked them against the code yet. Check story does.</p>
          </InfoButton>
        }
      />
      {brief.criteriaDerived && <p className={`text-meta ${MUTED}`}>Worked out from the description</p>}
      {brief.criteria.length === 0 ? (
        <p className={`text-meta ${MUTED}`}>No acceptance criteria.</p>
      ) : (
        <ol className={BOX} aria-labelledby={headingId}>
          {shown.map((c) => {
            const docs = docsItems.get(c.n);
            return (
              <li key={c.n} className={`${ROW_RULE} px-3 py-2.5`}>
                <div className="flex items-start gap-3 text-body text-ui-ink">
                  <span className={`w-9 shrink-0 pt-0.5 font-mono text-meta ${MUTED}`}>{c.n}</span>
                  <InlineMarkdown className="min-w-0 break-words">{c.text}</InlineMarkdown>
                </div>
                {docs != null && (
                  <div className="pl-12">
                    <StoryDocsCriterionDetail item={docs} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {brief.criteria.length > CRITERIA_SHOWN && (
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="px-1 text-meta text-ui-ink hover:underline touch:min-h-10">
          {all ? 'Show fewer' : `Show all ${brief.criteria.length} criteria`}
        </button>
      )}
    </section>
  );
}

// ---- also asked for ----

export function AlsoAskedFor({
  review,
  newComments,
}: {
  review: TicketReview | null;
  /** Ticket comments written after the check (`newSinceCheckIds`), oldest first. */
  newComments: readonly TicketComment[];
}): JSX.Element | null {
  const headingId = useId();
  const missing = useMemo(() => (review != null ? missingItems(review.items) : []), [review]);
  const n = missing.length + newComments.length;
  if (n === 0) return null;
  return (
    <section aria-labelledby={headingId} className="space-y-2" data-testid="story-also-asked" data-story-section="missing">
      <LedgerHeading
        id={headingId}
        title="Also asked for"
        count={n}
        info={
          <InfoButton title="Also asked for">
            <p>{STORY_MISSING_EXPLAINER}</p>
            <p>A comment on the ticket written after the check is listed as Not checked until the next check reads it.</p>
          </InfoButton>
        }
      />
      <ul className={BOX}>
        {review != null && missing.map((item) => <MissingLedgerRow key={item.id} item={item} review={review} />)}
        {newComments.map((c) => (
          <li key={c.id} className={ROW_RULE}>
            <button
              type="button"
              onClick={() => showTicketComment(c.id)}
              title="Show this comment in the ticket"
              className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-ui-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-accent touch:min-h-11"
              data-testid="story-new-comment-row"
            >
              <CriterionMark status="not_checked" decorative />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body text-ui-ink">{commentTitle(c.body) || 'A comment'}</span>
                <span className={`block text-meta ${MUTED}`}>
                  {c.author !== '' ? c.author : 'Someone'},{' '}
                  <time dateTime={c.createdAt} title={dateTime(c.createdAt)}>
                    {relativeTime(c.createdAt)}
                  </time>{' '}
                  · new since the check
                </span>
              </span>
              <span className={`shrink-0 pt-0.5 text-meta ${MUTED}`}>Not checked</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MissingLedgerRow({ item, review }: { item: TicketReviewItem; review: TicketReview }): JSX.Element {
  const owner = item.ownerPrId != null ? review.members.find((m) => m.prId === item.ownerPrId) : undefined;
  const posted = postedLabel(item, review.members, -1);
  return (
    <li className={`${ROW_RULE} flex items-start gap-3 px-3 py-2.5`}>
      <CriterionMark status="not_met" decorative />
      <div className="min-w-0 flex-1 space-y-0.5">
        {/* The item's own title leads; its 'M1'… ref is internal and never shown. */}
        <p className="whitespace-pre-wrap break-words text-body font-semibold text-ui-ink">{item.title}</p>
        {owner != null && (
          <p className={`text-meta ${MUTED}`}>
            Belongs in <MemberPrLink member={{ repo: owner.repo, number: owner.number, label: memberLabel(owner) }} />
          </p>
        )}
        {owner == null && item.noPrIn != null && <p className={`text-meta ${MUTED}`}>{noPrYetLabel(item.noPrIn, item.noPrUnlinked ?? null)}</p>}
        {item.body !== '' && (
          <p className="break-words text-body text-ui-ink">
            <PrRefText text={item.body} />
          </p>
        )}
        {item.path != null && item.path !== '' && (
          <EvidenceRef
            ev={{ prId: item.ownerPrId, path: item.path, line: item.line }}
            viewedPrId={null}
            members={review.members}
            changedPaths={NO_PATHS}
          />
        )}
        {posted != null && (
          <p className={`text-meta ${MUTED}`}>
            <PrRefText text={posted} />
          </p>
        )}
      </div>
      <span className="shrink-0 pt-0.5 text-meta text-ui-danger">Not done</span>
    </li>
  );
}

// ---- not asked for, and what the check says about itself ----

export function CheckTail({ review }: { review: TicketReview }): JSX.Element | null {
  const a = review.assessment;
  if (a == null) return null;
  return (
    <>
      <NotRequestedList items={a.notRequested} review={review} viewedPrId={null} changedPaths={NO_PATHS} />
      <TicketCheckNotes review={review} />
    </>
  );
}
