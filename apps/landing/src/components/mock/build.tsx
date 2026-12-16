import { useState, type CSSProperties, type ReactNode } from 'react';
import { BUILD } from '../../mock/acme';
import { SITE_NAME } from '../../lib/site';
import { Act, Btn, FindingRow, Group, MockFrame } from './kit';

// ---------------------------------------------------------------------------
// The /build page's mocks (pages/Build.tsx). Layout lives in pages/build.css, under `.lb.build`.
//
//  - TicketDesignMock mirrors apps/frontend/src/components/FlowDiagram.tsx as the story view's
//    Design panel draws it at full width (Ticket/StoryDetails.tsx): lane cards across the top
//    (what kind of thing, its name, New / Changed, its pull request), a dashed line down from each,
//    and one numbered step box per row, centred between its two lanes, with the step's word, its pull
//    request and what passes. Check = dotted line, Write = heavy line, Return = dashed line; the two
//    keys under it are the app's own words (LINE_KEY, lib/designGrid.ts CHANGE_KEY_LABEL). Under
//    961px the steps restack to one list and each says "from → to".
//  - TicketCheckMock mirrors the story view's ledger (Ticket/StoryViewBody.tsx, StoryStateLine.tsx, StoryLedger.tsx):
//    the work summary on top, the state line (ONE mark, the overall verdict: partial coverage here; "3 of 6
//    criteria met · 1 confirmed by hand"; on its right "reviewed 1 hour ago", the automatic check's ⓘ and
//    Re-check — no check sentence, no "changed since", no auto-check words), the Design show/hide button,
//    "Acceptance criteria" (mark, id, text, state word; a row that is not Met shows its reason), "Also asked
//    for" ("Not done"), "Not asked for", and "Docs check" with its button right after the heading and a point
//    with its quote; on the ledger's right the collapsed "Ticket as written" column, which opens the ticket's
//    text beside it (StoryDetails.tsx StoryTicketRail). `short` (the home hero): the work summary, the state
//    line, the criteria and the docs check only (no Design, no ticket column).
//  - CriteriaMapMock mirrors the ledger's "Acceptance criteria" rows as they open (Ticket/StoryLedger.tsx):
//    a row that is not Met starts open; opening a row shows how the code meets it, per pull request
//    (Merged or Open, the description's "how", the files) and, for one not met, the reason. A criterion
//    with no evidence shows no empty block. One met only by code outside the ticket says where on the row
//    itself ("Already in acme/statements (no PR on this ticket)"). LIVE.
//  - Both draw criterion 6 CONFIRMED BY HAND (BUILD.handCriterion; Ticket/StoryLedger.tsx, Ticket/CriterionMark.tsx
//    HandMark): a person mark, never a tick, the word "Confirmed by hand", and the hand count said APART after the
//    check's ("3 of 6 criteria met · 1 confirmed by hand"); no met count includes it. In CriteriaMapMock its row
//    opens to the hand line with Withdraw and Ask how to test; Withdraw takes it back to Can't tell, which offers
//    Ask how to test and Confirm by hand.
//  - LoopBodyMock mirrors the section the review loop adds to the pull request's description
//    (apps/backend/src/coding/story-build/loop/pr-body.ts loopBodySection).
// Every word comes from src/mock/acme.ts BUILD.
// ---------------------------------------------------------------------------

const { flow, ticket, check, loopBody, outsideCriterion: OUT, handCriterion: HAND } = BUILD;
const N = flow.lanes.length;
const centre = (id: string): number => {
  const i = flow.lanes.findIndex((l) => l.id === id);
  return ((i + 0.5) / N) * 100;
};
const kindOf = (id: string): string => flow.lanes.find((l) => l.id === id)?.kind ?? id;
const CHANGE_WORD = { new: 'New', changed: 'Changed', unchanged: null } as const;

function Step({ s }: { s: (typeof flow.steps)[number] }): JSX.Element {
  const a = centre(s.from);
  const b = centre(s.to);
  const self = s.from === s.to;
  const lo = Math.min(a, b);
  const hi = self ? Math.min(100, a + 100 / N) : Math.max(a, b);
  const dir = self ? 'self' : b > a ? 'to-r' : 'to-l';
  const style = { '--lo': `${lo}%`, '--hi': `${100 - hi}%` } as CSSProperties;
  const kind = s.word.toLowerCase();
  return (
    <li className={`bd-step ${dir} k-${kind}`} style={style}>
      <span className="seg a" aria-hidden="true" />
      <span className="bd-box">
        <span className="bd-top">
          <b className="bd-n">{s.n}</b>
          <b>{s.word}</b>
          <span className="bd-pr">{s.pr}</span>
        </span>
        <span className="bd-route">
          {self ? kindOf(s.from) : `${kindOf(s.from)} → ${kindOf(s.to)}`}
        </span>
        <span>{s.label}</span>
      </span>
      {self ? null : <span className="seg b" aria-hidden="true" />}
    </li>
  );
}

export function TicketDesignMock(): JSX.Element {
  const cols = { '--n': N } as CSSProperties;
  return (
    <MockFrame
      title="Ticket design"
      meta={`${ticket.key} ${ticket.title} · ${BUILD.prs.length} pull requests`}
      label={`The Ticket design of ${ticket.key}, across pull requests 612 and 1196. Six lanes, left to right: Refund form (new, web 1196), Refunds route, RefundPolicy and the orders and refunds tables (changed, payments 612), the daily ledger job and the email service (existing). Nine steps: the form calls the route with the amount and order id; the route checks the amount is above 0; it calls RefundPolicy; RefundPolicy reads the order and its refunds, writes a refund row, emits a refund event for the daily ledger and calls the email service; then the new total returns to the route and the form. No step checks the 30-day limit.`}
    >
      <div className="bd-flow" style={cols}>
        <ul className="bd-lanes">
          {flow.lanes.map((l) => (
            <li key={l.id} className={`bd-lane ch-${l.change}`}>
              <span className="bd-k">{l.kind}</span>
              <b>{l.label}</b>
              {CHANGE_WORD[l.change] || l.pr ? (
                <span className="bd-tags">
                  {CHANGE_WORD[l.change] ? <span className="bd-ch">{CHANGE_WORD[l.change]}</span> : null}
                  {l.pr ? <span className="bd-pr">{l.pr}</span> : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        <ol className="bd-steps">
          {flow.lanes.map((l) => (
            <span key={l.id} className="bd-line" aria-hidden="true" style={{ left: `${centre(l.id)}%` }} />
          ))}
          {flow.steps.map((s) => (
            <Step key={s.n} s={s} />
          ))}
        </ol>
        <div className="bd-keys">
          <span>
            <i className="kb new" /> New: added by the change
          </span>
          <span>
            <i className="kb changed" /> Changed: existing code it edits
          </span>
          <span>
            <i className="kb unchanged" /> Existing code it relies on
          </span>
          <span>
            <i className="kl check" /> Check: dotted line
          </span>
          <span>
            <i className="kl write" /> Write: heavy line, where data is kept
          </span>
          <span>
            <i className="kl return" /> Return: dashed line
          </span>
        </div>
      </div>
    </MockFrame>
  );
}

type Status = 'Met' | 'Partly met' | 'Not met' | "Can't tell";
/** A criterion's mark: shape AND colour (Ticket/CriterionMark.tsx). */
const MARK: Record<Status, string> = { Met: '✓', 'Partly met': '◐', 'Not met': '✕', "Can't tell": '?' };
const TONE: Record<Status, string> = { Met: 'green', 'Partly met': 'amber', 'Not met': 'red', "Can't tell": 'amber' };

/** "Confirmed by hand": a person on the accent ground (CriterionMark.tsx HandMark). */
function HandMark(): JSX.Element {
  return (
    <span className="mk-cmark t-hand" aria-hidden="true">
      <svg viewBox="0 0 12 12" fill="currentColor">
        <circle cx="6" cy="3.6" r="2.3" />
        <path d="M1.6 11.2c0-2.6 2-4.3 4.4-4.3s4.4 1.7 4.4 4.3z" />
      </svg>
    </span>
  );
}

function Mark({ status }: { status: string }): JSX.Element {
  const st = status as Status;
  return (
    <span className={`mk-cmark t-${TONE[st] ?? 'grey'}`} aria-hidden="true">
      {MARK[st] ?? '○'}
    </span>
  );
}

const ALL = [...ticket.criteria, { n: OUT.n, text: OUT.text, status: OUT.status }, { n: HAND.n, text: HAND.text, status: HAND.status }];
const MET = ALL.filter((c) => c.status === 'Met').length;
// The state line's ONE mark (lib/storyLedger.ts storyVerdict): all pass, partial coverage or not covered. A
// criterion confirmed by hand passes.
const PASSED = ALL.filter((c) => c.status === 'Met' || c.n === HAND.n).length;
const VERDICT: Status =
  PASSED === ALL.length ? 'Met' : PASSED > 0 || ALL.some((c) => c.status === 'Partly met') ? 'Partly met' : 'Not met';
const VERDICT_WORD: Record<Status, string> = {
  Met: 'All criteria pass',
  'Partly met': 'Partial coverage',
  'Not met': 'Not covered',
  "Can't tell": 'Not covered',
};

/** Criterion 6's head, confirmed by hand: the hand mark and word in place of the check's "Can't tell". */
function HandHead(): JSX.Element {
  return (
    <>
      <HandMark />
      <span className="mk-crit-ref">AC{HAND.n}</span>
      <span className="mk-crit-text">{HAND.text}</span>
      <span className="mk-crit-word t-hand">{HAND.word}</span>
    </>
  );
}

/** The row's head: mark, id, text, state word. */
function CritHead({ c, after }: { c: { n: number; text: string; status: string }; after?: ReactNode }): JSX.Element {
  return (
    <>
      <Mark status={c.status} />
      <span className="mk-crit-ref">AC{c.n}</span>
      <span className="mk-crit-text">
        {c.text}
        {after}
      </span>
      <span className={`mk-crit-word t-${TONE[c.status as Status] ?? 'grey'}`}>{c.status}</span>
    </>
  );
}

/** The app's ChevronIcon, drawn for the mock (components/Icons.tsx). */
function Chevron({ dir }: { dir: 'left' | 'right' | 'down' }): JSX.Element {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d={dir === 'left' ? 'M7.5 2.5 4 6l3.5 3.5' : dir === 'down' ? 'M2.5 4.5 6 8l3.5-3.5' : 'M4.5 2.5 8 6 4.5 9.5'} />
    </svg>
  );
}

/** `short` (the home hero): the work summary, the state line, the acceptance criteria and the docs check
 *  only. The two lists between them, Design and the ticket column are left out, never reworded, and the
 *  label says what is on show. */
export function TicketCheckMock({ short = false }: { short?: boolean } = {}): JSX.Element {
  const [ticketOpen, setTicketOpen] = useState(false);
  const criteria = `The story check for ${ticket.key}: ${VERDICT_WORD[VERDICT].toLowerCase()}, ${MET} of ${ALL.length} criteria met, and 1 confirmed by hand. Criteria 1 and 4 met in pull request 612; criterion 2 partly met, the retry path still sends two emails; criterion 3 not met, it belongs in 612; criterion 5 met already in acme/statements, with no pull request on this ticket; criterion 6, which the code cannot show, confirmed by hand by dana.`;
  const state = `Reviewed 1 hour ago, with an info button on the automatic check, and Re-check.`;
  const docs = 'The docs check finds criterion 3 matches the refund policy, and quotes it.';
  const ledger = (
    <>
      <Group first>Acceptance criteria</Group>
      <ul className="mk-crit">
        {ticket.criteria.map((c, i) => (
          <li key={c.n}>
            <CritHead c={c} />
            {c.status === 'Met' ? null : <span className="mk-crit-why">{check.why[i]}</span>}
          </li>
        ))}
        <li>
          <CritHead c={{ n: OUT.n, text: OUT.text, status: OUT.status }} after={<small className="mk-crit-out">{OUT.words}</small>} />
        </li>
        <li>
          <HandHead />
        </li>
      </ul>
      {short ? null : (
        <>
          <Group>Also asked for</Group>
          <ul className="mk-crit">
            <li>
              <Mark status="Not met" />
              <span className="mk-crit-text">{check.missing}</span>
              <span className="mk-crit-word t-red">Not done</span>
            </li>
          </ul>
          <Group>Not asked for (1)</Group>
          <FindingRow chip={check.notAsked.pr}>{check.notAsked.text}</FindingRow>
        </>
      )}
      <Group>
        Docs check <Btn>{check.docsButton}</Btn>
      </Group>
      <FindingRow chip="Matches" tone="green">
        AC3 · Refund policy › Time limits: “Refunds are accepted within 30 days of payment.”
      </FindingRow>
    </>
  );
  return (
    <MockFrame
      title={`${ticket.key} ${ticket.title}`}
      label={
        short
          ? `${BUILD.workSummary} ${criteria} ${state} ${docs}`
          : `${BUILD.workSummary} ${criteria} ${state} A Design button. Also asked for: an audit log entry, not done. Not asked for: one thing. ${docs} On the right, a narrow Ticket as written column opens the ticket's text; press it to open or close it.`
      }
    >
      <p className="mk-story-summary">{BUILD.workSummary}</p>
      <div className="mk-crit-state">
        <span className="mk-crit-marks" title={VERDICT_WORD[VERDICT]}>
          <Mark status={VERDICT} />
        </span>
        <b>
          {MET} of {ALL.length} criteria met <span className="mk-crit-clause">· {HAND.clause}</span>
        </b>
        <span className="mk-crit-side">
          <small>{check.reviewedAgo}</small>
          <span className="mk-info" title={check.autoInfo} aria-hidden="true">
            ⓘ
          </span>
          <Btn>{check.recheck}</Btn>
        </span>
      </div>
      {short ? null : (
        <p className="mk-story-toggles">
          <Btn>
            {check.design} <Chevron dir="down" />
          </Btn>
        </p>
      )}
      {short ? (
        ledger
      ) : (
        <div className={ticketOpen ? 'mk-story-cols open' : 'mk-story-cols'}>
          <div className="mk-story-main">{ledger}</div>
          {ticketOpen ? (
            <aside className="mk-story-ticket" aria-label="The ticket as written">
              <div className="mk-story-ticket-h">
                <b>Ticket</b>
                <button type="button" aria-expanded="true" aria-label="Hide the ticket as written" onClick={() => setTicketOpen(false)}>
                  <Chevron dir="right" />
                </button>
              </div>
              <small>As written in Jira</small>
              <p>{BUILD.asWritten}</p>
            </aside>
          ) : (
            <button type="button" className="mk-story-rail" aria-expanded="false" aria-label="Show the ticket as written" onClick={() => setTicketOpen(true)}>
              <Chevron dir="left" />
              <span>Ticket as written</span>
            </button>
          )}
        </div>
      )}
    </MockFrame>
  );
}

const MAP = BUILD.criteriaMap;
const prOf = (id: string) => MAP.prs.find((p) => p.id === id);
/** Rows that are not Met start open, as in the app. */
const FIRST_OPEN = new Set(ticket.criteria.filter((c) => c.status !== 'Met').map((c) => c.n));

export function CriteriaMapMock(): JSX.Element {
  const [open, setOpen] = useState<Set<number>>(() => new Set(FIRST_OPEN));
  // Criterion 6: confirmed by hand at first; Withdraw takes it back to Can't tell, Confirm by hand again.
  const [hand, setHand] = useState(true);
  const [handOpen, setHandOpen] = useState(true);
  const same = hand && handOpen && open.size === FIRST_OPEN.size && [...open].every((n) => FIRST_OPEN.has(n));
  return (
    <MockFrame
      live
      title="Acceptance criteria"
      meta={`${ticket.key} ${ticket.title}`}
      onReset={
        same
          ? null
          : () => {
              setOpen(new Set(FIRST_OPEN));
              setHand(true);
              setHandOpen(true);
            }
      }
      label={`The acceptance criteria of ${ticket.key}, each opening to how the code meets it. Criterion 1, met: web 1196, open, the form asks for an amount below the order total; payments 612, merged, RefundPolicy leaves the order open. Criterion 2, partly met, open: payments 612 sends the refund email, and the retry path sends it again. Criterion 3, not met, open: it belongs in 612. Criterion 4, met: payments 612 emits a refund event for the daily ledger. Criterion 5, met: already in acme/statements, with no pull request on this ticket. Criterion 6, open: the code cannot show it, and dana confirmed it by hand an hour ago; Withdraw takes it back to Can't tell, which offers Ask how to test and Confirm by hand. Press a row to open or close it.`}
    >
      <ul className="mk-crit live">
        {ticket.criteria.map((c, i) => {
          const links = MAP.links.filter((l) => l.n === c.n);
          const isOpen = open.has(c.n);
          const why = c.status === 'Met' ? null : check.why[i];
          return (
            <li key={c.n}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() =>
                  setOpen((o) => {
                    const next = new Set(o);
                    if (isOpen) next.delete(c.n);
                    else next.add(c.n);
                    return next;
                  })
                }
              >
                <CritHead c={c} />
              </button>
              {isOpen ? (
                <div className="mk-crit-body">
                  {links.map((l) => {
                    const pr = prOf(l.pr);
                    return (
                      <p key={l.pr}>
                        <span className="mk-crit-pr">
                          {pr?.state === 'merged' ? 'Merged' : 'Open'} {pr?.label ?? l.pr}
                        </span>{' '}
                        {l.how}
                        {l.files.map((f) => (
                          <code key={f}>{f}</code>
                        ))}
                      </p>
                    );
                  })}
                  {why != null ? <p className="mk-crit-why">{why}</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
        {/* Met by code outside the ticket: no pull request claims it, and the row says where it is. */}
        <li>
          <span className="mk-crit-row">
            <CritHead c={{ n: OUT.n, text: OUT.text, status: OUT.status }} after={<small className="mk-crit-out">{OUT.words}</small>} />
          </span>
        </li>
        {/* The code cannot show it ("Can't tell"): confirmed by hand, the reader's own statement. */}
        <li>
          <button type="button" aria-expanded={handOpen} onClick={() => setHandOpen((o) => !o)}>
            {hand ? <HandHead /> : <CritHead c={{ n: HAND.n, text: HAND.text, status: HAND.status }} />}
          </button>
          {handOpen ? (
            <div className="mk-crit-body">
              <p className="mk-crit-why">{HAND.why}</p>
              {hand ? (
                <p className="mk-crit-why">
                  {HAND.line}{' '}
                  <span className="mk-info" title={HAND.info} aria-hidden="true">
                    ⓘ
                  </span>
                </p>
              ) : null}
              <p className="mk-crit-acts">
                <Btn>{HAND.ask}</Btn>
                {hand ? (
                  <Act onClick={() => setHand(false)}>{HAND.withdraw}</Act>
                ) : (
                  <Act onClick={() => setHand(true)}>{HAND.confirm}</Act>
                )}
              </p>
            </div>
          ) : null}
        </li>
      </ul>
    </MockFrame>
  );
}

export function LoopBodyMock(): JSX.Element {
  return (
    <MockFrame
      title={`${ticket.key}: ${ticket.title}`}
      meta="acme/payments · description"
      label={`The end of the pull request's description: Review in ${SITE_NAME}. ${loopBody.reviewed} ${loopBody.counts}. ${loopBody.criteria}`}
    >
      <div className="bd-md">
        <b>## Review in {SITE_NAME}</b>
        <span>{loopBody.reviewed}</span>
        <span>{loopBody.counts}</span>
        <span>{loopBody.criteria}</span>
      </div>
    </MockFrame>
  );
}
