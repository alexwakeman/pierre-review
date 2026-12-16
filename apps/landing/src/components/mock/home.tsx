import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ACTIONS,
  CI_FAILURE,
  FIX,
  FIX_DIFF,
  PENDING,
  PRS,
  PR_VIEW,
  QUEUE_GROUPS,
  REVIEW_TAB,
  SAME_ISSUE,
  pendingTabCount,
  prLabel,
} from '../../mock/acme';
import type { PendingCardId, PendingTabId, PrTabId, QueueGroup, QueueItem } from '../../mock/acme';
import {
  Act,
  Btn,
  CheckRow,
  Chip,
  Diff,
  Group,
  Log,
  MockFrame,
  MockTabs,
  PrRow,
  TextBox,
  useAction,
} from './kit';

// The product mocks used by /ensemble-review and the docs (Review, Fix, Pending). Words and numbers: src/mock/acme.ts.
// Each LIVE mock starts in the state the prerendered HTML shows; the app
// surface it mirrors is listed in apps/landing/README.md.

const { refunds } = PRS;

// ---- small shared pieces -------------------------------------------------------

/** A button that runs once: idle label → busy label → a done chip. */
function RunButton({
  words,
  tone,
  doneTone = 'green',
}: {
  words: { idle: string; busy: string; done: string };
  tone?: 'go' | 'gold';
  doneTone?: 'green' | 'grey';
}): JSX.Element {
  const a = useAction();
  if (a.phase === 'done') {
    return (
      <span role="status">
        <Chip tone={doneTone}>{words.done}</Chip>
      </span>
    );
  }
  return (
    <Act tone={tone} onClick={() => a.run()} disabled={a.phase === 'busy'}>
      {a.phase === 'busy' ? words.busy : words.idle}
    </Act>
  );
}

/** A queue group's mark: shape AND colour (Blocker ◆ red, To fix ▲ amber, Question ○ blue, Minor ▬ grey, Done ✓ green). */
const GROUP_MARK: Record<QueueGroup, string> = { blocker: '◆', to_fix: '▲', question: '○', minor: '▬', done: '✓' };
export function GroupMark({ group }: { group: QueueGroup }): JSX.Element {
  return (
    <span className={`mk-gm g-${group}`} aria-hidden="true">
      {GROUP_MARK[group]}
    </span>
  );
}

/** lib/reviewQueue.ts queueGroupCountPhrase: "1 blocker", "8 to fix", "2 questions", "4 minor", "9 done". */
const countWords = (g: QueueGroup, n: number): string =>
  g === 'blocker'
    ? `${n} blocker${n === 1 ? '' : 's'}`
    : g === 'to_fix'
      ? `${n} to fix`
      : g === 'question'
        ? `${n} question${n === 1 ? '' : 's'}`
        : g === 'minor'
          ? `${n} minor`
          : `${n} done`;

/**
 * The AI Review tab: the verdict band FOLDED to one row (chevron, verdict, counts, then Diagram this PR, the
 * run button and the wrench, 2026-12-16; the chevron shows the summary and the meta row), then the queue in its
 * groups beside the open item. The list's ⋯ menu holds Check threads, Copy all and "Chat about this review";
 * the chat is not on the page until that, or "Add to chat" on an open AI finding. Done starts closed. The
 * wrench ("Fix from this review") opens the AI Fix tab.
 */
function ReviewQueue({ onTouch, onFix }: { onTouch: () => void; onFix: () => void }): JSX.Element {
  const items = REVIEW_TAB.items;
  // "Same issue": one row per set, drawn as its lead (an item folded into another carries `sameAs`).
  const rows = items.filter((i) => i.sameAs == null);
  const membersOf = (lead: QueueItem): QueueItem[] => [lead, ...items.filter((i) => i.sameAs === lead.id)];
  const [source, setSource] = useState<'All' | 'AI findings' | 'Reviewer threads'>('All');
  const [openId, setOpenId] = useState<string>(rows[0]?.id ?? '');
  // A member picked from the open item's "Same issue" list (null: the lead).
  const [memberId, setMemberId] = useState<string | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  // The review chat: collapsed until its title is pressed; "Add to chat" pins the open finding and opens it.
  const [chatOpen, setChatOpen] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const [bandOpen, setBandOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const sources = new Set(items.map((i) => i.kind.startsWith('AI finding')));
  // The band and the bar count a set ONCE, in its lead's group.
  const count = (g: QueueGroup): number => rows.filter((i) => i.group === g).length;
  const counts = QUEUE_GROUPS.filter((g) => g.id !== 'done' && count(g.id) > 0)
    .map((g) => countWords(g.id, count(g.id)))
    .join(', ');
  const isOf = (s: typeof source, i: QueueItem): boolean => s === 'All' || (s === 'AI findings') === i.kind.startsWith('AI finding');
  // "All" counts rows; a source chip counts the MEMBERS of that source and keeps a set holding one.
  const chipCount = (s: typeof source): number => (s === 'All' ? rows.length : items.filter((i) => isOf(s, i)).length);
  const shown = rows.filter((r) => membersOf(r).some((m) => isOf(source, m)));
  const lead = rows.find((i) => i.id === openId) ?? null;
  const set = lead ? membersOf(lead) : [];
  const open = set.find((m) => m.id === memberId) ?? lead;
  const touch = (fn: () => void) => () => {
    fn();
    onTouch();
  };
  const m = REVIEW_TAB.meta;
  return (
    <>
      <div className="mk-band">
        <div className="mk-band-top">
          <span>
            <button
              type="button"
              className="mk-disc"
              aria-expanded={bandOpen}
              aria-label={bandOpen ? 'Hide the summary' : 'Show the summary'}
              onClick={touch(() => setBandOpen((o) => !o))}
            />{' '}
            <Chip tone="red">{REVIEW_TAB.verdict}</Chip> <b>{counts}</b>
          </span>
          <span className="mk-band-acts">
            <span className="mk-muted">{m.design}</span>
            <Btn>{REVIEW_TAB.buttons.rereview}</Btn>
            <Act tone="go" onClick={onFix} label={REVIEW_TAB.buttons.fix}>
              <WrenchGlyph />
            </Act>
          </span>
        </div>
        {bandOpen ? (
          <>
            <p className="mk-note">{REVIEW_TAB.summary}</p>
            <p className="mk-band-meta">
              <span>{m.switcher}</span>
              <span>{m.posted}</span>
              <span>{REVIEW_TAB.followUp}</span>
            </p>
          </>
        ) : null}
      </div>
      <div className="mk-queue">
        <div className="mk-qlist">
          {/* The source chips show only when the queue mixes sources; the ⋯ menu sits on their right. */}
          <div className="mk-qtop">
            {sources.size > 1 ? (
              <div className="mk-chips" role="group" aria-label="Show">
                {REVIEW_TAB.filters.map((f) => (
                  <Act key={f} pressed={source === f} onClick={touch(() => setSource(f as typeof source))}>
                    {f} {chipCount(f as typeof source)}
                  </Act>
                ))}
              </div>
            ) : (
              <span />
            )}
            <span className="mk-more">
              <Act label={REVIEW_TAB.more.label} pressed={moreOpen} onClick={touch(() => setMoreOpen((o) => !o))}>
                ⋯
              </Act>
              {moreOpen ? (
                <span className="mk-more-menu" role="group" aria-label={REVIEW_TAB.more.label}>
                  {REVIEW_TAB.more.items.map((it) => (
                    <button
                      key={it}
                      type="button"
                      onClick={touch(() => {
                        if (it === 'Chat about this review') {
                          setChatOpen(true);
                          setMoreOpen(false);
                        }
                      })}
                    >
                      {it}
                    </button>
                  ))}
                </span>
              ) : null}
            </span>
          </div>
          {QUEUE_GROUPS.map((g) => {
            const groupRows = shown.filter((i) => i.group === g.id);
            if (groupRows.length === 0) return null;
            const closed = g.id === 'done' && !doneOpen;
            return (
              <Fragment key={g.id}>
                {g.id === 'done' ? (
                  <button type="button" className="mk-disc" aria-expanded={doneOpen} onClick={touch(() => setDoneOpen((o) => !o))}>
                    {g.label} {groupRows.length}
                  </button>
                ) : (
                  <p className="mk-qhead">
                    <GroupMark group={g.id} /> {g.label} {groupRows.length}
                  </p>
                )}
                {closed
                  ? null
                  : groupRows.map((i) => {
                      return (
                        <button
                          key={i.id}
                          type="button"
                          className="mk-qrow"
                          aria-current={openId === i.id ? 'true' : undefined}
                          onClick={touch(() => {
                            setOpenId(i.id);
                            setMemberId(null);
                          })}
                        >
                          <GroupMark group={i.group} />
                          {/* The row is its title only (ClaudeReviewQueue.tsx): the rest is the open item's chips. */}
                          <span className="t">{i.title}</span>
                        </button>
                      );
                    })}
              </Fragment>
            );
          })}
        </div>
        {open ? (
          <div className="mk-qitem" aria-live="polite">
            <b>
              <GroupMark group={open.group} /> {open.title}
            </b>
            <p className="mk-chips">
              {[...open.kind.split(' · '), open.who ?? 'Claude Opus 5.5', open.mark, SAME_ISSUE.count(membersOf(open).length)]
                .filter(Boolean)
                .map((c) => (
                  <span key={c} className="mk-chip">
                    {c}
                  </span>
                ))}
            </p>
            {open.kind.startsWith('AI finding') && open.group !== 'done' ? (
              <p>
                <Act
                  pressed={pins.includes(open.id)}
                  onClick={touch(() => {
                    setPins((p) => (p.includes(open.id) ? p : [...p, open.id]));
                    setChatOpen(true);
                  })}
                >
                  {pins.includes(open.id) ? REVIEW_TAB.chat.added : REVIEW_TAB.chat.add}
                </Act>
              </p>
            ) : null}
            {open.file ? <code>{open.file}</code> : null}
            <p>{open.text}</p>
            {open.reason ? <p className="mk-muted">{open.reason}</p> : null}
            {set.length > 1 ? (
              <div className="mk-same">
                <p className="mk-same-head">
                  <b>{SAME_ISSUE.heading}</b>{' '}
                  <span className="mk-info" title={SAME_ISSUE.info} aria-hidden="true">
                    ⓘ
                  </span>
                </p>
                {set
                  .filter((x) => x.id !== open.id)
                  .map((x) => (
                    <button key={x.id} type="button" className="mk-qrow" onClick={touch(() => setMemberId(x.id))}>
                      <span className="w">{SAME_ISSUE.noun(x.kind)}</span>
                      <span className="t">{x.title}</span>
                      {x.who ? <span className="w">{x.who}</span> : null}
                    </button>
                  ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {/* Not on the page until the ⋯ menu or Add to chat opens it; its title puts it away. */}
      {chatOpen ? (
      <div className="mk-chat">
        <button type="button" className="mk-disc" aria-expanded={chatOpen} onClick={touch(() => setChatOpen(false))}>
          {REVIEW_TAB.chat.title}
        </button>{' '}
        {pins.length > 0 ? <span className="mk-muted">{REVIEW_TAB.chat.count(pins.length, 0)}</span> : null}
        {chatOpen ? (
          <div className="mk-chat-body">
            {pins.length > 0 ? (
              <p className="mk-chips">
                {pins.map((id) => (
                  <Act
                    key={id}
                    label={`Remove from chat: ${items.find((i) => i.id === id)?.title ?? ''}`}
                    onClick={touch(() => setPins((p) => p.filter((x) => x !== id)))}
                  >
                    {items.find((i) => i.id === id)?.title} ×
                  </Act>
                ))}
              </p>
            ) : null}
            <TextBox value={REVIEW_TAB.chat.placeholder} />
          </div>
        ) : null}
      </div>
      ) : null}
    </>
  );
}

/** The app's wrench (the Fix tab's icon), drawn for the mock's "Fix from this review". */
function WrenchGlyph(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

// ---- the hero: the Pending board ------------------------------------------------

function PendingCardBody({ id }: { id: PendingCardId }): JSX.Element | null {
  const c = PENDING.cards[id];
  if (id === 'flaky') {
    return (
      <>
        <Log lines={CI_FAILURE.log} />
        <p className="mk-note">{CI_FAILURE.verdict}</p>
        <div className="mk-end">
          <RunButton words={ACTIONS.rerun} tone="go" />
        </div>
      </>
    );
  }
  if (id === 'land') {
    return (
      <div className="mk-end">
        <RunButton words={ACTIONS.merge} tone="go" />
      </div>
    );
  }
  if (id === 'waiting') {
    return (
      <div className="mk-end">
        <RunButton words={ACTIONS.nudge} doneTone="grey" />
      </div>
    );
  }
  return c.detail ? (
    <ul className="mk-lines">
      {c.detail.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  ) : null;
}

function PendingCards({
  tab,
  openId,
  setOpenId,
}: {
  tab: PendingTabId;
  openId: PendingCardId | null;
  setOpenId: (id: PendingCardId | null) => void;
}): JSX.Element {
  return (
    <>
      {/* My turn's one visible sentence, then its first group's heading (AttentionView.tsx,
          pendingTabs.ts myTurnSections). */}
      {tab === 'my_turn' ? (
        <>
          <p className="mk-muted mk-purpose">Pull requests where a person is waiting on you.</p>
          <p className="mk-muted mk-group">Waiting on you</p>
        </>
      ) : null}
      {PENDING.byTab[tab].map((id) => {
        const c = PENDING.cards[id];
        const open = openId === id;
        return (
          <PrRow
            key={id}
            open={open}
            onToggle={() => setOpenId(open ? null : id)}
            title={prLabel(c.pr)}
            repo={c.pr.repo}
            status={<Chip tone={c.tone}>{c.chip}</Chip>}
            why={
              <>
                {c.high ? <Chip tone="red">{c.high}</Chip> : null}
                <span>{c.why}</span>
                {c.size ? <Chip>{c.size}</Chip> : null}
              </>
            }
          >
            <PendingCardBody id={id} />
          </PrRow>
        );
      })}
      {/* AI reviews: the newest AI review on each PR, "New" since you last looked, then one block
          per earlier visit (Activity/PendingAiReviews.tsx). */}
      {tab === 'claude' ? (
        <>
          <p className="mk-muted mk-purpose">Latest AI review on each pull request</p>
          {PENDING.aiSeen.map((r, i) => (
            <Fragment key={r.pr.num}>
              {r.seen != null && r.seen !== PENDING.aiSeen[i - 1]?.seen ? (
                <p className="mk-muted mk-purpose">{r.seen}</p>
              ) : null}
              <PrRow
                title={prLabel(r.pr)}
                repo={r.pr.repo}
                status={<Chip tone={r.tone}>{r.verdict}</Chip>}
                why={
                  <>
                    {r.isNew ? <Chip tone="blue">New</Chip> : null}
                    <span>{`${r.by} · ${r.findings} · ${r.when}`}</span>
                  </>
                }
              />
            </Fragment>
          ))}
        </>
      ) : null}
    </>
  );
}


/**
 * Review chapter: My turn and Waiting on others, with a working Nudge. `initialTab`
 * 'waiting' opens on Waiting on others with its card open (the /teams page).
 */
export function PendingListMock({ initialTab = 'my_turn' }: { initialTab?: 'my_turn' | 'waiting' } = {}): JSX.Element {
  const initialOpen: PendingCardId | null = initialTab === 'waiting' ? 'waiting' : null;
  const [tab, setTab] = useState<PendingTabId>(initialTab);
  const [openId, setOpenId] = useState<PendingCardId | null>(initialOpen);
  const [round, setRound] = useState(0);
  return (
    <MockFrame
      live
      title="Pending"
      onReset={
        tab !== initialTab || openId !== initialOpen || round > 0
          ? () => {
              setTab(initialTab);
              setOpenId(initialOpen);
              setRound(0);
            }
          : null
      }
      label="Pending: one pull request waits for your review, one owes a reply; under Waiting on others, one is with sam and over target"
    >
      <MockTabs
        label="Pending tabs"
        tabs={PENDING.tabs
          .filter((t) => t.id === 'my_turn' || t.id === 'waiting')
          .map((t) => ({ ...t, count: pendingTabCount(t.id) }))}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setOpenId(t === 'waiting' ? 'waiting' : null);
          setRound((r) => r + 1);
        }}
        boxed
      >
        <PendingCards key={round} tab={tab} openId={openId} setOpenId={setOpenId} />
      </MockTabs>
    </MockFrame>
  );
}

// ---- one pull request ----------------------------------------------------------

type StepState = 'done' | 'current' | 'waiting' | 'skipped';

/** The step bar that heads AI Fix in every state: Choose · Setup · Plan · Fix · Check · Push, each
 *  done, current, waiting or skipped, with one short fact (lib/aiFixView.ts). `steps` is BY POSITION, in
 *  FIX.steps' order. */
function StepBar({ steps }: { steps: [StepState, string][] }): JSX.Element {
  return (
    <ol className="mk-steps" aria-label="Steps">
      {FIX.steps.map((name, i) => {
        const [state, fact] = steps[i] ?? ['waiting', 'waiting'];
        return (
          <li key={name} className={`s-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="dot" aria-hidden="true">
              {state === 'done' ? '✓' : ''}
            </span>
            <span>
              <b>{name}</b>
              <small>{fact}</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The running ledger's marks (FixLedger.tsx GROUP_MARK): Working on a dot, Fixed a tick, Waiting a grey dot. */
function RunMark({ g }: { g: 'working' | 'fixed' | 'waiting' }): JSX.Element {
  return g === 'fixed' ? (
    <span className="mk-gm g-done" aria-hidden="true">
      ✓
    </span>
  ) : (
    <span className={`mk-run ${g}`} aria-hidden="true" />
  );
}

/** AI Fix: tick items → Start fix → (Push when done: Pushed) or the ledger, the diff, the checks, the
 *  review rounds and the push bar → Push → Pushed. */
function FixFlow(): JSX.Element {
  const [ticked, setTicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(FIX.items.map((i) => [i.id, i.on])),
  );
  // "Push when done" is ticked by default, as in the app (components/AiFixTab.tsx).
  const [pushWhenDone, setPushWhenDone] = useState(true);
  const fix = useAction(900);
  const push = useAction();
  const picked = FIX.items.filter((i) => ticked[i.id]);
  const n = picked.length;
  const nItems = `${n} item${n === 1 ? '' : 's'}`;
  const setAll = (keep: (i: (typeof FIX.items)[number]) => boolean) =>
    setTicked(Object.fromEntries(FIX.items.map((i) => [i.id, keep(i)])));

  if (push.phase === 'done' || (fix.phase === 'done' && pushWhenDone)) {
    return (
      <>
        <StepBar steps={[['done', nItems], ['done', 'done'], ['skipped', 'skipped'], ['done', '1 turn'], ['done', '42 pass'], ['done', 'pushed']]} />
        <div className="mk-done" role="status">
          <Chip tone="green">
            {FIX.pushedTo} {PR_VIEW.branch} · <code>{FIX.pushedSha}</code>
          </Chip>
          <p className="mk-note">
            {push.phase !== 'done' && <>{FIX.pushedAuto}. </>}
            {n} of {n} fixed in <code>{FIX_DIFF.file}</code>.
          </p>
        </div>
      </>
    );
  }
  if (fix.phase === 'done') {
    return (
      <>
        <div className="mk-steprow">
          <StepBar steps={[['done', nItems], ['done', 'done'], ['skipped', 'skipped'], ['done', '1 turn'], ['done', '42 pass'], ['current', 'ready']]} />
          <span className="mk-end">
            <Act onClick={() => fix.reset()} disabled={push.phase === 'busy'}>
              {FIX.discard}
            </Act>
          </span>
        </div>
        <p className="mk-fixhead">
          <b>
            {n} of {n} fixed
          </b>
        </p>
        <div className="mk-fixgrid">
          <div className="mk-picks">
            <p className="mk-qhead">
              <span className="mk-gm g-done" aria-hidden="true">✓</span> {FIX.fixed} {n}
            </p>
            {picked.map((i) => (
              <p key={i.id} className="mk-qrow static">
                <span className="mk-gm g-done" aria-hidden="true">✓</span>
                <span className="t">
                  <code>{i.fixRef}</code> {i.text}
                </span>
              </p>
            ))}
          </div>
          <div>
            <Diff file={FIX_DIFF.file} lines={FIX_DIFF.lines} />
            <p className="mk-note">{FIX.checks}</p>
          </div>
        </div>
        <Group>The work</Group>
        <p className="mk-note">{FIX.said}</p>
        {/* AI Fix's own review rounds, before the push (the app's FixLoopSection). */}
        <div className="mk-chips" style={{ marginBottom: 8 }} aria-label={FIX.roundsTitle}>
          {FIX.rounds.map((r) => (
            <Chip key={r}>{r}</Chip>
          ))}
        </div>
        <p className="mk-note">{FIX.roundsLine}</p>
        <div className="mk-pushbar">
          <span>
            <small className="mk-muted">{FIX.commitLabel}</small>
            <TextBox mono value={FIX.commit} />
          </span>
          <span>
            <small className="mk-muted">{FIX.sendTo}</small>
            <span>{FIX.prBranch}</span>
          </span>
          <Act tone="go" onClick={() => push.run()} disabled={push.phase === 'busy'}>
            {push.phase === 'busy' ? FIX.pushing : FIX.push}
          </Act>
        </div>
      </>
    );
  }
  if (fix.phase === 'busy') {
    // Mid-run, as the agent says how each item goes (the app's running ledger): the first item fixed, the next
    // being worked on, the rest waiting. The agent's word, not a checked result: the report at the end replaces it.
    const said = picked.map((i, k) => ({ i, g: k === 0 && n > 1 ? 'fixed' : k <= 1 ? 'working' : 'waiting' }) as const);
    const fixedNow = said.filter((x) => x.g === 'fixed').length;
    const groups = (['working', 'fixed', 'waiting'] as const).filter((g) => said.some((x) => x.g === g));
    return (
      <>
        <StepBar steps={[['done', nItems], ['done', 'done'], ['skipped', 'skipped'], ['current', 'turn 1'], ['waiting', 'waiting'], ['waiting', 'waiting']]} />
        <p className="mk-fixhead">
          <b>Fixing {nItems}</b> · {fixedNow > 0 ? `${fixedNow} fixed` : 'turn 1'}
        </p>
        <p className="mk-note">{FIX.running}</p>
        <div className="mk-picks">
          {groups.map((g, gi) => (
            <Fragment key={g}>
              <p className="mk-qhead">
                <RunMark g={g} /> {FIX.runningGroups[g]} {said.filter((x) => x.g === g).length}{' '}
                {gi === 0 ? (
                  <span className="mk-info" title={FIX.runningInfo} aria-hidden="true">
                    ⓘ
                  </span>
                ) : null}
              </p>
              {said
                .filter((x) => x.g === g)
                .map(({ i }) => (
                  <p key={i.id} className="mk-qrow static">
                    <RunMark g={g} />
                    <span className="t">
                      <code>{i.fixRef}</code> {i.text}
                    </span>
                  </p>
                ))}
            </Fragment>
          ))}
        </div>
      </>
    );
  }
  // "Same issue": a set is ONE row in its lead's section ("+1 same"); its tick box ticks every member.
  const leads = FIX.items.filter((i) => i.sameAs == null);
  const membersOf = (lead: (typeof FIX.items)[number]) => [lead, ...FIX.items.filter((i) => i.sameAs === lead.id)];
  const sections = [...new Set(leads.map((i) => i.section))];
  return (
    <>
      <StepBar
        steps={[['current', `${n} of ${FIX.items.length} ticked`], ['waiting', 'waiting'], ['skipped', 'skipped'], ['waiting', 'waiting'], ['waiting', 'waiting'], ['waiting', 'waiting']]}
      />
      <div className="mk-fixhead">
        <b>{FIX.choose}</b> · {n} of {FIX.items.length} ticked
        <span className="mk-chips" role="group" aria-label="Tick">
          <Act onClick={() => setAll(() => true)}>{FIX.presets.all}</Act>
          <Act onClick={() => setAll((i) => i.group === 'blocker' || i.group === 'to_fix')}>{FIX.presets.blockerAndToFix}</Act>
          <Act onClick={() => setAll(() => false)}>{FIX.presets.none}</Act>
        </span>
      </div>
      <div className="mk-picks">
        {sections.map((sec) => {
          const rows = leads.filter((i) => i.section === sec);
          // A heading ticks and counts its rows' MEMBERS: the ticked count is a count of items.
          const members = rows.flatMap(membersOf);
          const on = members.filter((i) => ticked[i.id]).length;
          return (
            <Fragment key={sec}>
              <label className="mk-pick head">
                <input
                  type="checkbox"
                  checked={on === members.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < members.length;
                  }}
                  onChange={(e) => setTicked((t) => ({ ...t, ...Object.fromEntries(members.map((r) => [r.id, e.target.checked])) }))}
                />
                <span>
                  <b>{sec}</b> {on} of {members.length}
                </span>
              </label>
              {rows.map((i) => {
                const set = membersOf(i);
                const same = SAME_ISSUE.count(set.length);
                return (
                  <label key={i.id} className="mk-pick">
                    <input
                      type="checkbox"
                      checked={set.every((x) => ticked[x.id])}
                      ref={(el) => {
                        if (el) el.indeterminate = set.some((x) => ticked[x.id]) && !set.every((x) => ticked[x.id]);
                      }}
                      onChange={(e) => setTicked((t) => ({ ...t, ...Object.fromEntries(set.map((x) => [x.id, e.target.checked])) }))}
                    />
                    <span>
                      <GroupMark group={i.group} /> {i.ref ? <code>{i.ref}</code> : null} {i.text}
                      {same ? <span className="mk-muted"> {same}</span> : null}
                    </span>
                  </label>
                );
              })}
            </Fragment>
          );
        })}
      </div>
      <div className="mk-end">
        <span className="mk-muted">
          {n} ticked · {FIX.fits}
        </span>
        <label className="mk-pick">
          <input type="checkbox" checked={pushWhenDone} onChange={(e) => setPushWhenDone(e.target.checked)} />
          <span>{FIX.pushWhenDone}</span>
        </label>
        <Act tone="gold" onClick={() => fix.run()} disabled={n === 0}>
          {FIX.start}
        </Act>
      </div>
    </>
  );
}

function PrPanel({ tab, onTouch, onFix }: { tab: PrTabId; onTouch: () => void; onFix: () => void }): JSX.Element {
  if (tab === 'overview') {
    return (
      <>
        {PR_VIEW.overview.map((r) => (
          <CheckRow key={r.name} name={r.name} state={r.state} tone={r.tone} />
        ))}
      </>
    );
  }
  if (tab === 'changes') {
    const t = PR_VIEW.changes.thread;
    return (
      <Diff
        file={PR_VIEW.changes.file}
        lines={PR_VIEW.changes.lines}
        after={
          <div className="mk-thread">
            <Chip tone="red">{t.sev}</Chip>
            <span>{t.text}</span>
            <Chip>{t.state}</Chip>
          </div>
        }
      />
    );
  }
  if (tab === 'ai_fix') return <FixFlow />;
  return <ReviewQueue onTouch={onTouch} onFix={onFix} />;
}

/** Review chapter: one pull request with its detail tabs. Opens on AI Review. */
export function ReviewMock(): JSX.Element {
  const [tab, setTab] = useState<PrTabId>('claude_review');
  const [round, setRound] = useState(0);
  const [touched, setTouched] = useState(false);
  // A new key on Reset, so an opened disclosure closes again.
  const [gen, setGen] = useState(0);
  return (
    <MockFrame
      live
      title={prLabel(refunds)}
      onReset={
        tab !== 'claude_review' || round > 0 || touched
          ? () => {
              setTab('claude_review');
              setRound(0);
              setGen((g) => g + 1);
              setTouched(false);
            }
          : null
      }
      label="Pull request 612 with its Overview, Changes, AI Review and AI Fix tabs. The AI review asks for changes and was posted automatically: one blocker, one to fix and one minor, and two done. The blocker and one of Sam's threads are the same issue, so they are one row, marked +1 same, and counted once. Pick a row to read it; Add to chat pins a finding to the review chat, which opens under the list; the wrench, Fix from this review, opens AI Fix"
    >
      <MockTabs
        label="Pull request tabs"
        tabs={PR_VIEW.tabs}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setRound((r) => r + 1);
        }}
        boxed
      >
        <PrPanel
          key={`${gen}-${round}`}
          tab={tab}
          onTouch={() => setTouched(true)}
          onFix={() => {
            setTab('ai_fix');
            setRound((r) => r + 1);
          }}
        />
      </MockTabs>
    </MockFrame>
  );
}


// ---- fix -------------------------------------------------------------------------

/** Remount-on-reset wrapper: a live mock whose state lives in its children. */
function Resettable({
  label,
  title,
  right,
  children,
}: {
  label: string;
  title: ReactNode;
  right?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const [key, setKey] = useState(0);
  const [touched, setTouched] = useState(false);
  return (
    <MockFrame
      live
      title={title}
      right={right}
      label={label}
      onReset={
        touched
          ? () => {
              setKey((k) => k + 1);
              setTouched(false);
            }
          : null
      }
    >
      <div
        key={key}
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('button, input, select')) setTouched(true);
        }}
      >
        {children}
      </div>
    </MockFrame>
  );
}

export function FixMock(): JSX.Element {
  return (
    <Resettable
      title={`AI Fix · #${refunds.num}`}
      label="AI Fix on pull request 612: the steps Choose, Setup, Plan, Fix, Check and Push; tick the items, start the fix in a sandbox, read what was fixed beside the diff and the test result, then push it"
    >
      <FixFlow />
    </Resettable>
  );
}




// ---- ship ------------------------------------------------------------------------






// ---- see -------------------------------------------------------------------------


