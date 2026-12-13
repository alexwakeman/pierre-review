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
  pendingTabCount,
  prLabel,
} from '../../mock/acme';
import type { PendingCardId, PendingTabId, PrTabId, QueueGroup } from '../../mock/acme';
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

/** A queue group's mark: shape AND colour (Blocker ◆ red, To fix ▲ amber, Your call ○ blue, Done ✓ green). */
const GROUP_MARK: Record<QueueGroup, string> = { blocker: '◆', to_fix: '▲', your_call: '○', done: '✓' };
export function GroupMark({ group }: { group: QueueGroup }): JSX.Element {
  return (
    <span className={`mk-gm g-${group}`} aria-hidden="true">
      {GROUP_MARK[group]}
    </span>
  );
}

const countWords = (g: QueueGroup, n: number): string =>
  g === 'blocker' ? `${n} blocker${n === 1 ? '' : 's'}` : g === 'to_fix' ? `${n} to fix` : g === 'your_call' ? `${n} for you to decide` : `${n} done`;

/**
 * The AI Review tab: the verdict band (verdict, counts, the review's own summary, the follow-up line,
 * one quiet meta row, the run buttons, the segmented bar), then the queue in four groups beside the
 * open item. Done starts closed. "Fix from this review" opens the AI Fix tab.
 */
function ReviewQueue({ onTouch, onFix }: { onTouch: () => void; onFix: () => void }): JSX.Element {
  const items = REVIEW_TAB.items;
  const [source, setSource] = useState<'All' | 'AI findings' | 'Reviewer threads'>('All');
  const [openId, setOpenId] = useState<string>(items[0]?.id ?? '');
  const [doneOpen, setDoneOpen] = useState(false);
  const count = (g: QueueGroup): number => items.filter((i) => i.group === g).length;
  const counts = QUEUE_GROUPS.filter((g) => g.id !== 'done' && count(g.id) > 0)
    .map((g) => countWords(g.id, count(g.id)))
    .join(', ');
  const ofSource = (s: typeof source) =>
    items.filter((i) => s === 'All' || (s === 'AI findings') === i.kind.startsWith('AI finding'));
  const shown = ofSource(source);
  const open = items.find((i) => i.id === openId) ?? null;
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
            <Chip tone="red">{REVIEW_TAB.verdict}</Chip> <b>{counts}</b>
          </span>
          <span className="mk-band-acts">
            <Btn>{REVIEW_TAB.buttons.rereview}</Btn>
            <Btn>{REVIEW_TAB.buttons.post}</Btn>
            <Act tone="go" onClick={onFix}>
              {REVIEW_TAB.buttons.fix}
            </Act>
          </span>
        </div>
        <p className="mk-note">
          <b>{REVIEW_TAB.followUp}</b> {REVIEW_TAB.summary}
        </p>
        <p className="mk-band-meta">
          <span>{m.switcher}</span>
          <code>{m.sha}</code>
          <span>{m.posted}</span>
          <span>{m.ticket}</span>
          <span>{m.design}</span>
        </p>
        <div
          className="mk-segbar"
          role="img"
          aria-label={QUEUE_GROUPS.map((g) => countWords(g.id, count(g.id))).join(', ')}
        >
          {QUEUE_GROUPS.map((g) => (
            <span key={g.id} className={`g-${g.id}`} style={{ flexGrow: count(g.id) }} />
          ))}
        </div>
      </div>
      <div className="mk-queue">
        <div className="mk-qlist">
          <div className="mk-chips" role="group" aria-label="Show">
            {REVIEW_TAB.filters.map((f) => (
              <Act key={f} pressed={source === f} onClick={touch(() => setSource(f as typeof source))}>
                {f} {ofSource(f as typeof source).length}
              </Act>
            ))}
          </div>
          {QUEUE_GROUPS.map((g) => {
            const rows = shown.filter((i) => i.group === g.id);
            if (rows.length === 0) return null;
            const closed = g.id === 'done' && !doneOpen;
            return (
              <Fragment key={g.id}>
                {g.id === 'done' ? (
                  <button type="button" className="mk-disc" aria-expanded={doneOpen} onClick={touch(() => setDoneOpen((o) => !o))}>
                    {g.label} {rows.length}
                  </button>
                ) : (
                  <p className="mk-qhead">
                    <GroupMark group={g.id} /> {g.label} {rows.length}
                  </p>
                )}
                {closed
                  ? null
                  : rows.map((i) => (
                      <button
                        key={i.id}
                        type="button"
                        className="mk-qrow"
                        aria-current={openId === i.id ? 'true' : undefined}
                        onClick={touch(() => setOpenId(i.id))}
                      >
                        <GroupMark group={i.group} />
                        <span className="t">{i.title}</span>
                        {i.mark ? <span className="mk-qmark">{i.mark}</span> : null}
                        <span className="w">{i.who}</span>
                      </button>
                    ))}
              </Fragment>
            );
          })}
        </div>
        {open ? (
          <div className="mk-qitem" aria-live="polite">
            <p className="mk-muted">
              <GroupMark group={open.group} /> {open.kind}
            </p>
            <b>{open.title}</b>
            <p className="mk-muted">{open.who}</p>
            {open.file ? <code>{open.file}</code> : null}
            <p>{open.text}</p>
            {open.reason ? <p className="mk-muted">{open.reason}</p> : null}
          </div>
        ) : null}
      </div>
    </>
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

/** The step bar that heads AI Fix in every state: Choose · Plan · Fix · Check · Push, each done,
 *  current, waiting or skipped, with one short fact (lib/aiFixView.ts). */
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
        <StepBar steps={[['done', nItems], ['skipped', 'skipped'], ['done', '1 turn'], ['done', '42 pass'], ['done', 'pushed']]} />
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
          <StepBar steps={[['done', nItems], ['skipped', 'skipped'], ['done', '1 turn'], ['done', '42 pass'], ['current', 'ready']]} />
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
            {picked.map((i, k) => (
              <p key={i.id} className="mk-qrow static">
                <span className="mk-gm g-done" aria-hidden="true">✓</span>
                <span className="t">
                  <code>{i.ref ?? `F${k + 1}`}</code> {i.text}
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
    return (
      <>
        <StepBar steps={[['done', nItems], ['skipped', 'skipped'], ['current', 'setting up'], ['waiting', 'waiting'], ['waiting', 'waiting']]} />
        <p className="mk-fixhead">
          <b>Fixing {nItems}</b> · {FIX.busy}
        </p>
        <div className="mk-picks">
          {picked.map((i) => (
            <p key={i.id} className="mk-qrow static">
              <GroupMark group={i.group} />
              <span className="t">{i.text}</span>
              <span className="w">Waiting</span>
            </p>
          ))}
        </div>
      </>
    );
  }
  const sections = [...new Set(FIX.items.map((i) => i.section))];
  return (
    <>
      <StepBar
        steps={[['current', `${n} of ${FIX.items.length} ticked`], ['skipped', 'skipped'], ['waiting', 'waiting'], ['waiting', 'waiting'], ['waiting', 'waiting']]}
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
          const rows = FIX.items.filter((i) => i.section === sec);
          const on = rows.filter((i) => ticked[i.id]).length;
          return (
            <Fragment key={sec}>
              <label className="mk-pick head">
                <input
                  type="checkbox"
                  checked={on === rows.length}
                  onChange={(e) => setTicked((t) => ({ ...t, ...Object.fromEntries(rows.map((r) => [r.id, e.target.checked])) }))}
                />
                <span>
                  <b>{sec}</b> {on} of {rows.length}
                </span>
              </label>
              {rows.map((i) => (
                <label key={i.id} className="mk-pick">
                  <input
                    type="checkbox"
                    checked={ticked[i.id] ?? false}
                    onChange={(e) => setTicked((t) => ({ ...t, [i.id]: e.target.checked }))}
                  />
                  <span>
                    <GroupMark group={i.group} /> {i.ref ? <code>{i.ref}</code> : null} {i.text}
                  </span>
                </label>
              ))}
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
      label="Pull request 612 with its Overview, Changes, AI Review and AI Fix tabs. The AI review asks for changes and was posted automatically: one blocker, one to fix and one for you to decide, and two done. Pick a row to read it; Fix from this review opens AI Fix"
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
      label="AI Fix on pull request 612: the steps Choose, Plan, Fix, Check and Push; tick the items, start the fix in a sandbox, read what was fixed beside the diff and the test result, then push it"
    >
      <FixFlow />
    </Resettable>
  );
}




// ---- ship ------------------------------------------------------------------------






// ---- see -------------------------------------------------------------------------


