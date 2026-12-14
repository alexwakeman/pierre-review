import type { DocMeta } from '../../types';
import { Btn, Card, DocLink, FindingRow, H2, H3, Illustration, Note, Pill, Steps, Tip, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'Check a pull request against its story',
  summary:
    "The story check reads the ticket a pull request names and says, criterion by criterion, how far the ticket's pull requests deliver it.",
};

function StoryCheckSection(): JSX.Element {
  return (
    <Illustration
      label="The Ticket PAY-142 tab on pull request 612: a partial coverage mark, 2 of 4 criteria met, the check's summary, checked 1 hour ago, Story check starts in 1m 40s, and Re-check; then the acceptance criteria, each with its state"
      caption="The story check at the top of a pull request's Ticket tab, then the criteria."
      title="#612 Partial refunds"
      meta="Ticket PAY-142"
    >
      <Card title="2 of 4 criteria met" chip={<Btn>Re-check</Btn>}>
        <p>The two pull requests deliver partial refunds. The 30-day limit is still missing.</p>
        <p className="muted">reviewed 1 hour ago · Story check starts in 1m 40s ⓘ</p>
      </Card>
      <FindingRow chip="Met" tone="green">
        AC1 A partial refund keeps the order open
      </FindingRow>
      <FindingRow chip="Partly met" tone="amber">
        AC2 The customer gets one email — Code in #612, the retry path still sends two
      </FindingRow>
      <FindingRow chip="Not met" tone="red">
        AC3 No refunds after 30 days — Belongs in #612
      </FindingRow>
      <FindingRow chip="Met" tone="green">
        AC4 The refund reaches the daily ledger
      </FindingRow>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        A code review asks &ldquo;is this code right?&rdquo;. A story check asks &ldquo;does this work do what the
        ticket asked for?&rdquo;. Ensemble reads the ticket from your issue tracker, reads every open and merged pull
        request that names it, in any repository of yours, and judges each acceptance criterion against the code.
        It is one check per ticket, not per pull request, so a ticket split across three pull requests gets one
        answer.
      </p>


      <H2 id="what-you-need">What you need</H2>
      <ul>
        <li>
          An issue tracker for the workspace (<DocLink to="integrations/jira">Jira</DocLink>,{' '}
          <DocLink to="integrations/github-issues">GitHub Issues</DocLink>,{' '}
          <DocLink to="integrations/linear">Linear</DocLink> or <DocLink to="integrations/notion">Notion</DocLink>),
          so Ensemble can find the ticket a pull request names. Every story is read from the tracker.
        </li>
        <li>
          AI set up in <DocLink to="settings/ai">Settings → AI</DocLink>, with Claude or Codex signed in.
        </li>
      </ul>

      <H2 id="where-you-see-it">Where you see it</H2>
      <ul>
        <li>
          In the <DocLink to="this-sprint/story-view">story view</DocLink>, and in a pull request&rsquo;s{' '}
          <DocLink to="pull-request/ticket">Ticket tab</DocLink>, which is the same view: the whole ticket across all
          its pull requests, criterion by criterion, and what each pull request adds.
        </li>
        <li>
          On the pull request&rsquo;s Ticket tab label: how many criteria are met and one mark for the check, for
          example <Ui>Ticket PAY-142</Ui> <Ui>2/4</Ui>. See <DocLink to="pull-request/ticket">Ticket tab</DocLink>.
        </li>
        <li>
          In a pull request&rsquo;s <Ui>AI Review</Ui> tab, the line under the verdict shows <Ui>Add tickets</Ui> when
          the pull request has no ticket, or <Ui>Story check</Ui> when a checked ticket has no Ticket tab. Either opens
          the <Ui>Story check</Ui> panel: this pull request&rsquo;s share of the ticket, what belongs in it, and the
          button that posts its gaps.
        </li>
        <li>On This Sprint cards (&ldquo;3 of 4 criteria met&rdquo;) and on Open pull requests, as a coverage chip.</li>
      </ul>
      <StoryCheckSection />

      <H2 id="what-the-check-says">What the check says</H2>
      <ul>
        <li>
          <strong>A summary</strong> of two or three short sentences: how far the pull requests deliver the ticket,
          and the most important thing left.
        </li>
        <li>
          <strong>Each criterion with a status</strong>: <Ui>Met</Ui>, <Ui>Met outside code changes</Ui>,{' '}
          <Ui>Partly met</Ui>, <Ui>Not met</Ui> or <Ui>Can&rsquo;t tell from the code</Ui>, the pull request that does
          it, and the evidence. See <DocLink to="story-checks/acceptance-criteria">Acceptance criteria</DocLink>.
        </li>
        <li>
          <strong>Also asked for</strong>: things the title or description asks for that no criterion names and no
          pull request does. Ticket comments written since the check are listed here too, as <Ui>Not checked</Ui>.
        </li>
        <li>
          <strong>Not asked for</strong>: work in the pull requests that the ticket does not ask for.
        </li>
        <li>
          <strong>What each PR adds</strong> (in the story view): a plain description of each pull request&rsquo;s
          part.
        </li>
        <li>
          <strong>Reference docs</strong>, when docs are on for reviews: passages from your library that support or
          contradict the story. See <DocLink to="docs-library/docs-in-reviews">Docs in reviews</DocLink>.
        </li>
      </ul>

      <H2 id="run-a-check">Run a check</H2>
      <Steps>
        <li>
          Open the pull request and choose its <Ui>Ticket</Ui> tab, or open the ticket&rsquo;s story view.
        </li>
        <li>
          Press <Ui>Check story</Ui> (or <Ui>Re-check</Ui> when one has run), at the right of the line under the
          ticket&rsquo;s title.
        </li>
        <li>Wait for the result. A check usually takes a few minutes, as the agent reads every pull request.</li>
      </Steps>
      <p>
        To stop a check that is waiting in line or running, press <Ui>Stop</Ui> in the <Ui>Story check</Ui> panel
        (open it from the <Ui>AI Review</Ui> tab). A
        stopped automatic check does not start again by itself until something changes: a push, a pull request
        joining or merging, a change to the ticket or a new comment. The line says &ldquo;No automatic story check
        — you stopped it&rdquo;.
      </p>

      <H3 id="when-the-pull-request-names-no-ticket">When the pull request names no ticket</H3>
      <p>
        Ensemble finds tickets in the pull request&rsquo;s title and branch name (on GitHub Issues, in its &ldquo;Fixes
        #12&rdquo; links; on Linear, also in Linear&rsquo;s own links). If the ticket is not there:
      </p>
      <Steps>
        <li>
          On the <Ui>AI Review</Ui> tab, press <Ui>Add tickets</Ui> in the line under the verdict.
        </li>
        <li>
          Paste one or more ticket links or keys, like <code>PROJ-123</code>. Ensemble shows a chip for each one it can
          read.
        </li>
        <li>
          Press <Ui>Check</Ui>. Ensemble links the tickets to the pull request and starts one check per ticket.
        </li>
      </Steps>
      <p>
        A ticket on another tracker or another site is refused, because Ensemble only reads the workspace&rsquo;s own
        tracker with its own sign-in. Without a tracker there is no story check.
      </p>

      <H2 id="automatic-checks">Automatic checks</H2>
      <p>
        When <DocLink to="ai-review/auto-review">auto review</DocLink> is on for the workspace, Ensemble checks a ticket
        by itself when its pull requests change: a push, a pull request joining or merging, a change to the ticket
        text, or a new comment while a criterion is not done.
      </p>
      <ul>
        <li>
          <strong>A two-minute wait.</strong> Ensemble waits until the ticket&rsquo;s pull requests have been quiet for 2
          minutes, so a burst of pushes, or three pull requests linked a minute apart, gets one check. Every new
          change restarts the 2 minutes. After 20 minutes of changes it starts anyway.
        </li>
        <li>
          <strong>A few words say when.</strong> Beside <Ui>Re-check</Ui>, the story view says, for example,
          &ldquo;Story check starts in 1m 40s&rdquo;; its ⓘ gives the reason (&ldquo;waiting 2 quiet minutes after the
          last push to backend#615&rdquo;), or why no check will start: &ldquo;No automatic story check — auto review
          is off in this workspace&rdquo;.
        </li>
        <li>
          <strong>Not when every criterion is met.</strong> When the latest check found every acceptance criterion
          met, Ensemble does not check the ticket again by itself. The line says &ldquo;No automatic story check — the
          last one found every criterion met&rdquo;. A change to the ticket text starts automatic checks again, because
          the criteria may have changed. This Sprint&rsquo;s <Ui>Refresh</Ui> skips these tickets too.
        </li>
        <li>
          <strong>The spend budget.</strong> An automatic check is skipped when your{' '}
          <DocLink to="settings/ai-usage-and-spend">daily or weekly AI quota</DocLink> is used.
        </li>
      </ul>
      <Tip>
        <Ui>Re-check</Ui> is never held by the wait, the limit, the budget or an all-met check. It always starts a
        check now.
      </Tip>

      <H2 id="post-the-gaps">Post the gaps to GitHub</H2>
      <p>
        The criteria that are not met, and the things also asked for, are &ldquo;gaps&rdquo;. Each gap belongs to one
        pull request: the one where the check says the code should go. On that pull request&rsquo;s{' '}
        <Ui>AI Review</Ui> tab, press <Ui>Story check</Ui> or <Ui>Add tickets</Ui>, where the line under the verdict
        shows one, to open the <Ui>Story check</Ui> panel, then{' '}
        <Ui>Post 1 gap to this PR</Ui> (the number changes) to post them as one comment. A gap is
        posted once; a later check posts only new gaps, in a new comment.
      </p>
      <Warning>
        Posting writes a comment on GitHub under your account. It happens only when you press the button, unless the
        workspace has auto-posting on, which posts automatic checks on your own pull requests. See{' '}
        <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting</DocLink>.
      </Warning>

      <H2 id="code-outside-the-ticket">Code outside the ticket</H2>
      <p>
        A story check also reads code that is not part of the ticket, so it can check how the repositories fit
        together and see work that is already done:
      </p>
      <ul>
        <li>
          the workspace&rsquo;s other repositories, at their default branch: your related repositories first, then the
          rest by name, at most 12. The check names the ones it left out;
        </li>
        <li>open pull requests in related repositories on the same branch as a ticket pull request, but not linked to the ticket.</li>
      </ul>
      <p>
        A criterion that only this code does counts as <Ui>Met</Ui> and says where: &ldquo;Already in acme/api (no PR
        on this ticket)&rdquo; or &ldquo;In api#88 (same branch, not linked to the ticket)&rdquo;. Counts name these
        apart, for example &ldquo;3 of 4 met, 1 already outside the ticket&rdquo;. Work that belongs in a repository
        with no pull request reads &ldquo;No PR yet in acme/api&rdquo;. It is never posted, because there is no pull
        request to post it on.
      </p>
      <Note>
        A change in that code does not start a new check, so a line such as &ldquo;Already in acme/api&rdquo; can be a
        little out of date until the next check. Turn it off in{' '}
        <DocLink to="settings/ai-review#story-checks-read-every-repository">Settings → AI review</DocLink>.
      </Note>

      <H2 id="when-a-check-is-out-of-date">When a check is out of date</H2>
      <p>
        A check is tied to the ticket text and to each pull request&rsquo;s latest commit. It goes out of date when
        the story is edited, a pull request is pushed, joins, leaves or merges, or a person comments while a
        criterion is not done. The header names what changed, for example &ldquo;api#88 pushed since&rdquo;, and the
        last result stays on screen until the next one.
      </p>
      <Note>
        A ticket with more than 30 open and merged pull requests is not checked; Ensemble says how many there are rather
        than check a sample. Closed pull requests that were not merged do not count.
      </Note>

      <H2 id="the-pull-request-review-and-the-ticket">The pull request review and the ticket</H2>
      <p>
        The pull request&rsquo;s own AI review does not judge the story; that is the story check&rsquo;s job. It does
        use the ticket in one way: just before a review runs, Ensemble reads the ticket again and passes on its{' '}
        <strong>open points</strong>, the decisions the ticket left undecided (&ldquo;wording to be confirmed by
        design&rdquo;). The review lists them under <Ui>Open points</Ui>, marked <Ui>Not blocking</Ui>, with the code
        that depends on each. They never change the review&rsquo;s verdict. Where open points come from is set per
        issue type in <DocLink to="integrations/jira#choose-the-ticket-fields">Ticket fields</DocLink>.
      </p>

      <H2 id="why-it-helps">Why it helps</H2>
      <p>
        Most &ldquo;done&rdquo; tickets that come back were not wrong; they were incomplete. A story check reads the
        whole ticket, across repositories, against the code, and puts what is left in front of the developer while
        the pull request is still open.
      </p>
    </>
  );
}
