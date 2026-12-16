import type { DocMeta } from '../../types';
import { DocLink, FindingRow, H2, Illustration, Note, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Ticket tab',
  summary: 'The linked ticket\'s story inside the pull request: the story check, the criteria, the pull requests, the ticket\'s text and its design.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        When a pull request names a ticket from the workspace's issue tracker, it gets a tab for that ticket,
        labelled with the ticket's key alone, after a ticket icon, for example <Ui>PAY-142</Ui>. The tab is the ticket's story view,
        inside the pull request: the ticket, its acceptance criteria, its comments, the other pull requests for
        the same ticket, and the story check. A pull request that names two tickets gets two tabs.
      </p>
      <p>
        Once the story check has run, the tab label also shows how many criteria are met and one mark for the check,
        for example <Ui>PAY-142</Ui> <Ui>2/4</Ui> with a half-filled circle. The marks: a tick (all criteria
        pass), a half-filled circle (partial coverage), a cross (not covered) and a ring (not checked). Point at the
        tab to read the verdict in words. A criterion you confirmed by hand counts as met, as on the tab&rsquo;s own
        page; pointing at the tab names them apart, for example <Ui>1 confirmed by hand</Ui>.
      </p>


      <H2 id="what-you-see">What you see</H2>
      <ul>
        <li>
          One row with the ticket's key, type, a link to it in the tracker, <Ui>Open ticket tab</Ui>, its status and
          assignee; then its title.
        </li>
        <li>A short paragraph on what the story delivers.</li>
        <li>
          The state of the story check: one mark for the criteria as a whole (all pass, partial coverage or not
          covered; a criterion you confirmed by hand passes), how many are met (for example{' '}
          <Ui>2 of 4 criteria met</Ui>, then <Ui>· 1 confirmed by hand</Ui> when you confirmed one), when it ran,
          an ⓘ on the automatic check, and <Ui>Re-check</Ui>.
        </li>
        <li>
          The acceptance criteria, worked out from the whole ticket, each with what the story check found: <Ui>Met</Ui>, <Ui>Partly met</Ui>,{' '}
          <Ui>Not met</Ui>, <Ui>Can&rsquo;t tell</Ui> or <Ui>Not checked</Ui>. Every criterion starts closed. Open one
          for the reason; <Ui>Where in the code</Ui> under it lists the pull requests and files.
        </li>
        <li>
          <Ui>Also asked for</Ui>, <Ui>Not asked for</Ui>, the docs check, <Ui>Ask about this story</Ui> (closed until
          you open it), and every pull request for the ticket, open and merged, one line each.
        </li>
        <li>
          <Ui>Ticket as written</Ui>, a narrow column on the right of the criteria, closed each time: press it to
          show the ticket's own text and its comments (the ones new since the last check marked) above the criteria;
          its arrow closes it. In a very narrow pane it is one line above the criteria instead.
        </li>
        <li>
          Under the state of the check, <Ui>Design</Ui>: press it to show the design in full.
        </li>
        <li>
          When the check found gaps that are not posted yet, <Ui>Post 1 gap to this PR</Ui> (or{' '}
          <Ui>Post 2 gaps to api#88</Ui>) sits at the end of that row. It posts them as one comment on that pull
          request. Only the pull request&rsquo;s Ticket tab offers it.
        </li>
      </ul>

      <Illustration
        label="The Ticket PAY-142 tab with four acceptance criteria: two met, one partly met, one not met, which is open with its reason."
        caption="The criteria of PAY-142, as the story check sees them."
      >
        <p>
          <b>2 of 4 criteria met</b>
        </p>
        <FindingRow chip="Met" tone="green">
          AC1 Partial refund keeps the order open
        </FindingRow>
        <FindingRow chip="Partly met" tone="amber">
          AC2 Customer gets one email — the retry path still sends two
        </FindingRow>
        <FindingRow chip="Not met" tone="red">
          AC3 No refunds after 30 days — Belongs in #612
        </FindingRow>
        <FindingRow chip="Met" tone="green">
          AC4 Refund reaches the daily ledger
        </FindingRow>
      </Illustration>

      <H2 id="what-you-can-do">What you can do</H2>
      <ul>
        <li>
          Run or re-run the story check, where the AI features are on. On a criterion marked{' '}
          <Ui>Can&rsquo;t tell</Ui>, <Ui>Ask how to test</Ui> puts that question to the story&rsquo;s chat. See{' '}
          <DocLink to="story-checks/overview">Story checks</DocLink>.
        </li>
        <li>
          Once you have checked a <Ui>Can&rsquo;t tell</Ui> criterion yourself, press <Ui>Confirm by hand</Ui>. It gets
          its own mark and its own count, and no count of met criteria includes it. See{' '}
          <DocLink to="story-checks/acceptance-criteria#confirm-by-hand">Confirm a criterion by hand</DocLink>.
        </li>
        <li>
          Open the full story view in its own tab with <Ui>Open ticket tab</Ui>, in the row under the tab's title, or{' '}
          <Ui>Open story</Ui> in the pull request's <Ui>…</Ui> menu.
          See <DocLink to="this-sprint/story-view">The story view</DocLink>.
        </li>
      </ul>
      <Note>
        The tab is listed only when the pull request names a ticket Ensemble can open, and the workspace has a tracker
        connected. Ensemble reads the ticket from what it stored when the pull request arrived; opening the tab does
        not call the tracker. See <DocLink to="settings/integrations">Settings → Integrations</DocLink>.
      </Note>
    </>
  );
}
