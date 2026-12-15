import { useStoryLinkOpener } from '../../lib/ticketTab.js';
import { safeExternalUrl } from '../../lib/ui.js';
import { usePinnedTabs } from '../../store/pinnedTabs.js';
import { ExternalLinkIcon, PartialCircleIcon } from '../Icons.js';
import { InfoButton } from '../InfoModal.js';
import { FOCUS_RING } from '../ui/cx.js';
import { type ReleaseSteps, type StepTicketModel, type WorkChipModel, type WorkPrChip } from './releaseGraphModel.js';

// "DO THIS NEXT" (docs/RELEASES.md § Releases tab): THE best next step, the first of the steps read off the
// ticket list (`releaseSteps`, folded in ReleasesView — nothing here fetches). One card: the tickets to
// finish, then the list's cards that become releasable. Every ticket names its key, title and the tracker's status, and opens the story
// TRAY (the page's `StoryOpenOverride`, the same drawer as the rest of This Sprint).

/** A ticket as one line: key, title, status. A button that opens the story tray. */
function TicketLine({
  ident,
  ticketKey,
  title,
  status,
  testId,
}: {
  ident: string;
  ticketKey: string;
  title: string | null;
  status: string | null;
  testId: string;
}): JSX.Element {
  const open = useStoryLinkOpener();
  return (
    <button
      type="button"
      onClick={() => open({ ident, key: ticketKey, title })}
      title={[ticketKey, title, status].filter((x) => x != null && x !== '').join(' · ')}
      data-testid={testId}
      data-ident={ident}
      className={`inline min-w-0 max-w-full break-words rounded-ui px-1 text-left text-meta text-ui-ink hover:bg-ui-hover ${FOCUS_RING}`}
    >
      <span className="font-medium">{ticketKey}</span>
      {title != null && title !== '' && <> {title}</>}
      {status != null && <span className="whitespace-nowrap text-ui-mute"> · {status}</span>}
    </button>
  );
}

/** One work item: a ticket (key, title, status → the tray; else its tracker page), or a new tag in words; a
 *  ticket's open PRs follow it. */
export function WorkChip({ chip }: { chip: WorkChipModel }): JSX.Element {
  let main: JSX.Element;
  if (chip.kind === 'story' && chip.ident != null) {
    main = <TicketLine ident={chip.ident} ticketKey={chip.key ?? chip.label} title={chip.ticketTitle} status={chip.status} testId="release-work-chip" />;
  } else if (chip.kind === 'tracker') {
    const href = safeExternalUrl(chip.url);
    const words = (
      <>
        <span className="font-medium">{chip.label}</span>
        {chip.ticketTitle != null && <> {chip.ticketTitle}</>}
        {chip.status != null && <span className="whitespace-nowrap text-ui-mute"> · {chip.status}</span>}
      </>
    );
    const cls = `inline min-w-0 max-w-full break-words rounded-ui px-1 text-meta text-ui-ink ${FOCUS_RING}`;
    main =
      href != null ? (
        <a href={href} target="_blank" rel="noreferrer noopener" title={chip.title} className={`${cls} hover:bg-ui-hover`} data-testid="release-work-chip" data-work={chip.id}>
          {words}
          <ExternalLinkIcon size={10} className="ml-1 inline align-baseline" />
        </a>
      ) : (
        <span title={chip.title} className={cls} data-testid="release-work-chip" data-work={chip.id}>
          {words}
        </span>
      );
  } else {
    main = (
      <span title={chip.title} className="px-1 text-meta text-ui-ink" data-testid="release-work-chip" data-work={chip.id}>
        {chip.label}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1">
      {main}
      {chip.viaLink && <span className="shrink-0 text-meta text-ui-mute">(a tracker link)</span>}
      {chip.prs.map((p) => (
        <WorkPr key={p.key} pr={p} />
      ))}
      {chip.inCycle && <span className="text-meta text-ui-warn" title="These tickets wait on each other in the tracker">waits in a loop</span>}
    </span>
  );
}

function WorkPr({ pr }: { pr: WorkPrChip }): JSX.Element {
  const openPrDetailTab = usePinnedTabs((s) => s.openPrDetailTab);
  const cls = `inline-flex shrink-0 items-center rounded-ui px-1 text-meta text-ui-warn underline decoration-ui-line underline-offset-2 hover:decoration-ui-ink ${FOCUS_RING}`;
  const title = `Open pull request ${pr.label}`;
  if (pr.prId == null) {
    return (
      <a href={safeExternalUrl(pr.url)} target="_blank" rel="noreferrer noopener" title={title} className={cls}>
        {pr.label}
      </a>
    );
  }
  const prId = pr.prId;
  return (
    <button
      type="button"
      title={title}
      onClick={() =>
        openPrDetailTab(
          { id: prId, number: pr.number, title: pr.label, repoFullName: pr.repoFullName, authorLogin: null, authorDisplayName: null, authorAvatarUrl: null },
          { fromActivity: true },
        )
      }
      className={cls}
    >
      {pr.label}
    </button>
  );
}

function ReleasedTicket({ t }: { t: StepTicketModel }): JSX.Element {
  return <TicketLine ident={t.ident} ticketKey={t.key} title={t.title} status={t.status} testId="release-step-ticket" />;
}

/** "Do this next": THE best next step only — the first step up the ticket list from the ★ (`releaseSteps`).
 *  With no step, a walk that stopped at a card still being read says so. */
export function ReleasePlanStrip({ plan, trackerName }: { plan: ReleaseSteps; trackerName: string | null }): JSX.Element | null {
  const { steps, stoppedAt } = plan;
  const c = steps[0] ?? null;
  if (c == null && stoppedAt == null) return null;
  const tracker = trackerName ?? 'the tracker';
  return (
    <section aria-label="Do this next" className="space-y-1.5" data-testid="release-plan">
      <div className="flex items-center gap-2">
        <h3 className="text-meta font-medium text-ui-mute">Do this next</h3>
        <InfoButton title="Do this next">
          <p>
            The work to finish first. It makes the next tickets above the ★ in the list below releasable. A release ships
            everything below its tag, so this step comes before any other.
          </p>
          <p>A ticket marked “a tracker link” is work {tracker} says a ticket is blocked by.</p>
          <p>Select a ticket to see its story.</p>
        </InfoButton>
      </div>
      {c != null && (
        <div data-testid="release-move" data-best className="min-w-0 rounded-ui border-2 border-ui-accent bg-ui-raise p-2.5">
          <div className="grid min-w-0 gap-y-1.5">
            <div className="min-w-0 space-y-0.5">
              <p className="text-meta font-semibold text-ui-ink">Finish</p>
              <ul className="min-w-0 space-y-0.5">
                {c.work.map((w) => (
                  <li key={w.id} className="min-w-0">
                    <WorkChip chip={w} />
                  </li>
                ))}
              </ul>
              {c.partial && (
                <p className="flex items-center gap-1 text-meta text-ui-mute">
                  <PartialCircleIcon size={11} className="shrink-0" />
                  Still reading some tickets: there may be more
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-meta text-ui-mute">Then releasable</p>
              <ul className="min-w-0 space-y-0.5">
                {c.releases.map((t) => (
                  <li key={t.ident} className="min-w-0">
                    <ReleasedTicket t={t} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
      {c == null && stoppedAt != null && (
        <p className="flex flex-wrap items-center gap-1 text-meta text-ui-mute" data-testid="release-plan-stopped">
          <PartialCircleIcon size={11} className="shrink-0" />
          Still checking from
          <ReleasedTicket t={stoppedAt} />
        </p>
      )}
    </section>
  );
}
