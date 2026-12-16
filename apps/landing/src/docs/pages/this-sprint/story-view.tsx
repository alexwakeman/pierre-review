import type { DocMeta } from '../../types';
import { Btn, Card, DocLink, FindingRow, H2, H3, Illustration, Kbd, Note, Pill, Steps, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: "Open a ticket's story",
  summary:
    "The story view shows one ticket: what it asks for, how far its pull requests deliver it, its comments, and every pull request on it.",
};

function StoryHeader(): JSX.Element {
  return (
    <Illustration
      label="The story view of PAY-142 Partial refunds: status In Review; a short paragraph on what the story delivers; a partial coverage mark and 2 of 4 criteria met, reviewed 1 hour ago, 1 new comment since this check, the automatic check's ⓘ and Re-check; then the acceptance criteria, and on their right a narrow Ticket as written column that opens the ticket's text"
      caption="The top of a story view in its own tab: the ticket, what it delivers, the state of the story check, then the criteria. The narrow column on the right opens the ticket as written. The panel on This Sprint has no such column."
      title="PAY-142 · Ticket"
    >
      <Card title="PAY-142 Partial refunds" chip={<Pill tone="blue">In Review</Pill>}>
        <p>
          A customer can refund part of an order and the order stays open. The customer gets one email, and the
          refund reaches the daily ledger.
        </p>
        <p>
          <b>2 of 4 criteria met</b>{' '}
          <span className="muted">reviewed 1 hour ago · 1 new comment since this check · ⓘ</span> <Btn>Re-check</Btn>
        </p>
      </Card>
      <Card title="Acceptance criteria" chip={<Pill>Ticket as written</Pill>}>
        <FindingRow chip="Met" tone="green">
          AC1 A partial refund keeps the order open
        </FindingRow>
        <FindingRow chip="Partly met" tone="amber">
          AC2 The customer gets one email — the retry path still sends two
        </FindingRow>
        <FindingRow chip="Not met" tone="red">
          AC3 No refunds after 30 days — Belongs in #612
        </FindingRow>
        <FindingRow chip="Met" tone="green">
          AC4 The refund reaches the daily ledger
        </FindingRow>
      </Card>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        The story view is Ensemble&rsquo;s page for one ticket. It brings together what the tracker says, what the
        team said in the comments, what the pull requests deliver, and what is still missing. It works for any
        ticket on the workspace&rsquo;s tracker, including a ticket with no pull request yet.
      </p>


      <H2 id="open-it">Open it</H2>
      <p>The same story view opens in two places:</p>
      <ul>
        <li>
          <strong>In a panel on This Sprint.</strong> Select a card, a ticket key in a call-out, or a key in an answer.
          The panel opens on the right, over the board, so no card moves. Use the arrows in its header, or{' '}
          <Kbd>j</Kbd> and <Kbd>k</Kbd>, for the next and previous ticket, and <Kbd>Esc</Kbd> to close it. Drag its
          edge to make it wider. The panel has no <Ui>Ticket as written</Ui>: open the ticket&rsquo;s tab to read the
          ticket&rsquo;s text and comments.
        </li>
        <li>
          <strong>In its own tab</strong>, named &ldquo;PAY-142 · Ticket&rdquo;. Use the arrow in a card&rsquo;s
          corner, <Ui>Open ticket tab</Ui> in the panel, a ticket chip on a pull request, the pull request&rsquo;s{' '}
          <Ui>Open story</Ui> menu item, the <Ui>Stories</Ui> results of a search, or <Kbd>⌘</Kbd> <Kbd>K</Kbd>.
        </li>
      </ul>
      <p>
        A pull request&rsquo;s own Ticket tab shows the same content for each ticket the pull request names. See{' '}
        <DocLink to="pull-request/ticket">The pull request&rsquo;s Ticket tab</DocLink>.
      </p>

      <H2 id="what-you-see">What you see</H2>
      <StoryHeader />

      <H3 id="the-header">The header</H3>
      <ul>
        <li>
          One row: the key, the issue type, a link <Ui>Open in Jira</Ui> (or the name of your tracker), the status and
          the assignee. On Jira the status is a menu, and on Jira, GitHub Issues and Linear the assignee is a menu (see
          below). In a pull request&rsquo;s Ticket tab the row also has <Ui>Open ticket tab</Ui>.
        </li>
        <li>The title.</li>
      </ul>

      <H3 id="what-it-delivers">What the story delivers</H3>
      <p>
        Under the title, a short paragraph says what the story delivers, in at most three sentences. Ensemble writes
        it the first time AI reads the ticket, and again when the ticket&rsquo;s text changes. Until then, the sprint
        brief&rsquo;s summary is shown, if there is one.
      </p>

      <H3 id="the-state-line">The state of the check</H3>
      <p>
        One mark for the criteria as a whole: a tick when all pass, a half circle for partial coverage, a cross
        when none is covered. A criterion you confirmed by hand passes. Then how many are met (&ldquo;2 of 4
        criteria met&rdquo;) and any you confirmed by hand, said apart (&ldquo;· 1 confirmed by hand&rdquo;). On
        the right: when it was checked, any new comments (&ldquo;1 new comment since this check&rdquo;), an ⓘ that
        says whether the automatic story check is on and when it starts, and <Ui>Re-check</Ui>. See{' '}
        <DocLink to="story-checks/overview">Story checks</DocLink>.
      </p>

      <H3 id="the-ticket-section">The main column</H3>
      <p>In this order, each part drawn only when it has something to show:</p>
      <ol>
        <li>
          <strong>Acceptance criteria</strong>: one row per criterion, with its mark, its number, its text and its
          state. Every row starts closed. Open one to see the reason, then <Ui>Where in the code</Ui> for the pull
          requests that move it forward, merged or open, how each does it, and the files. A criterion that only{' '}
          <Ui>Can&rsquo;t tell</Ui> offers <Ui>Ask how to test</Ui>, which puts that question in the chat below, and{' '}
          <Ui>Confirm by hand</Ui>, for when you have checked it yourself (see{' '}
          <DocLink to="story-checks/acceptance-criteria#confirm-by-hand">Confirm a criterion by hand</DocLink>).
          Before any check: the criteria from the ticket, numbered, or &ldquo;Worked out from the description&rdquo;
          when the ticket has none written. See <DocLink to="story-checks/acceptance-criteria">Acceptance criteria</DocLink>.
        </li>
        <li>
          <strong>Also asked for</strong>: what the ticket&rsquo;s title or description asks for that no criterion
          covers and no pull request does, and each ticket comment written since the check, as{' '}
          <Ui>Not checked</Ui>.
        </li>
        <li>
          <strong>Not asked for</strong>: work in the pull requests the ticket does not ask for.
        </li>
        <li>
          <strong>Docs check</strong>, with <Ui>Check against docs</Ui> right after the heading. See{' '}
          <DocLink to="story-checks/check-against-docs">Check against docs</DocLink>.
        </li>
      </ol>

      <H3 id="the-pull-requests">The pull requests</H3>
      <p>
        Last, <Ui>Pull requests</Ui> lists each open pull request on one line: its number and
        title, the author, its size, then its facts with the most serious first (the AI review&rsquo;s verdict and
        worst count, CI, whether it can merge), and <Ui>Open review</Ui>. Merged pull requests follow, then, closed,{' '}
        <Ui>Closed without merging</Ui>. A ticket with none says &ldquo;No pull requests for this ticket yet.&rdquo;
        Pull requests in other workspaces are counted, not listed. <Ui>What each PR adds</Ui> sits under the list.
      </p>

      <H3 id="ticket-and-design">Ticket and Design</H3>
      <ul>
        <li>
          <strong>Ticket as written</strong>, in the story&rsquo;s tab and the pull request&rsquo;s Ticket tab only (the
          panel on This Sprint has none), starts closed each time you open the story: a narrow column on the right
          of the criteria, with the number of comments (for example <Ui>Ticket as written · 2 comments</Ui>). Press it
          to open <Ui>As written in Jira</Ui> (or your tracker), then the comments, with &ldquo;New since the
          check&rdquo; on the ones written after it. On a wide screen it opens beside the criteria, on a narrow one
          above them; its arrow closes it again. Where there is no room for the column, it is one{' '}
          <Ui>Ticket as written</Ui> line above the criteria. A long ticket stops level with the rest of the page,
          with <Ui>Show the whole ticket</Ui> to read the rest. See{' '}
          <DocLink to="story-checks/ticket-comments">Ticket comments</DocLink>.
        </li>
        <li>
          <Ui>Design</Ui>, a button with a small arrow under the state of the check: with two or more pull requests,
          how the pieces fit; with one, that pull request&rsquo;s own design. It opens in full, at the width of the
          page, the same diagram the Review tab shows. Ensemble remembers whether you left it showing.{' '}
          <Ui>Draw design</Ui> or <Ui>Redraw design</Ui> is in its heading. See{' '}
          <DocLink to="ai-review/design-diagrams">Design diagrams</DocLink>.
        </li>
      </ul>

      <H2 id="what-you-can-do">What you can do</H2>
      <Steps>
        <li>
          Press <Ui>Re-check</Ui> to run the story check again now.
        </li>
        <li>
          On a criterion marked <Ui>Can&rsquo;t tell</Ui>, press <Ui>Ask how to test</Ui>, then <Ui>Ask</Ui>. Once you
          have checked it yourself, press <Ui>Confirm by hand</Ui>; <Ui>Withdraw</Ui> takes it back.
        </li>
        <li>
          Press <Ui>Check against docs</Ui> to compare the story with your{' '}
          <DocLink to="docs-library/overview">docs library</DocLink>.
        </li>
        <li>
          On This Sprint, press <Ui>Implement</Ui> on a not-started or in-progress ticket with no pull request to have AI plan and
          build it, or <Ui>Fill gaps</Ui> on a started ticket to build only the criteria the check found not met.
          Nothing is pushed until you press Push, unless you tick{' '}
          <DocLink to="implement-story/push#review-and-fix">After the build: review and fix, then open the pull request</DocLink>.
          See <DocLink to="implement-story/overview">Implement story</DocLink>.
        </li>
        <li>On Jira, change the ticket&rsquo;s status from the status menu.</li>
        <li>On Jira, GitHub Issues and Linear, assign the ticket from the assignee menu.</li>
      </Steps>

      <H2 id="change-the-status-in-jira">Change the status in Jira</H2>
      <p>
        On a Jira ticket the status chip is a menu. Opening it asks Jira which statuses the ticket can move to from
        here. Pick one and Jira changes the ticket at once; Ensemble then reads the status back and shows it everywhere.
      </p>
      <Warning>
        This writes to Jira as the owner of the workspace&rsquo;s Jira token. There is no confirm step: the change is
        made when you pick the status. Ensemble lists only statuses it can make without Jira&rsquo;s own form, and says
        &ldquo;Your Jira token cannot change this issue.&rdquo; when the token may not. On GitHub Issues, Linear and
        Notion the status is shown and not changed.
      </Warning>
      <H2 id="assign-the-ticket">Assign the ticket</H2>
      <p>
        On Jira, GitHub Issues and Linear the assignee is a menu. Opening it asks your tracker who can be assigned
        this ticket: on Jira the people assignable in the ticket&rsquo;s project, on GitHub the people assignable in
        the issue&rsquo;s repository, on Linear the active members of the ticket&rsquo;s team. Type to find a person,
        or pick <Ui>Unassigned</Ui>. The ticket changes at once; Ensemble then reads the assignee back and shows it
        everywhere, including the People board. If the tracker refuses, the menu shows the person you had before and
        says why in one line.
      </p>
      <Warning>
        This writes to your tracker: on Jira as the owner of the workspace&rsquo;s Jira token, on GitHub as you, on
        Linear as the owner of the saved Linear key. There is no confirm step. On GitHub, the person you pick becomes
        the issue&rsquo;s only assignee. Ensemble keeps the list of people for 10 minutes, so a new team member can take
        that long to appear. On Notion the assignee is shown and not changed: Ensemble only reads Notion.
      </Warning>
      <Note>
        The story view reads what Ensemble has already stored. Opening it does not call your tracker. Ensemble reads the
        tracker in the background; see <DocLink to="integrations/jira#how-often-ensemble-reads">How often Ensemble reads</DocLink>.
      </Note>

      <H2 id="ask-about-this-story">Ask about this story</H2>
      <p>
        Under <Ui>Docs check</Ui>, <Ui>Ask about this story</Ui> starts closed: press its heading to open it. Then
        ask for advice about the ticket and its pull requests. Pick a ready-made question or type your own, then press{' '}
        <Ui>Ask</Ui>:
      </p>
      <ul>
        <li>
          <Ui>How to test</Ui>: what to do, step by step, to prove the ticket is done once its pull requests are merged,
          and what still needs doing.
        </li>
        <li>
          <Ui>Integration</Ui>: how the change fits with the other services, repositories, configuration and data.
        </li>
        <li>
          <Ui>Risks</Ui> and <Ui>Criteria check</Ui>.
        </li>
      </ul>
      <p>
        The agent reads the ticket, every pull request&rsquo;s changes in full and its code, the changes of the
        story&rsquo;s latest <DocLink to="implement-story/overview">Implement story</DocLink> build (pushed or not),
        every repository in the workspace, the workspace&rsquo;s reference documents and the sprint&rsquo;s other stories. It also gets your Claude memory,
        CLAUDE.md and skills for these projects, the same ones Implement story uses (Settings → Sandbox). It only reads:
        it runs nothing and changes nothing. It gets ready when you open the story, so the first answer starts quickly, and closes after 10 minutes
        without use. Chats are saved with the story: pick an earlier one in the menu to read it or ask a follow-up.
      </p>
      <p>
        When an Implement story build finishes, Ensemble asks <Ui>How to test</Ui> for you, so the steps are waiting here.
        See <DocLink to="implement-story/push#how-to-test">How to test after a build</DocLink>.
      </p>

      <H2 id="why-it-helps">Why it helps</H2>
      <p>
        A ticket is often delivered by several pull requests in several repositories, and its real scope lives
        partly in the comments. The story view is the one place that holds all of it, so &ldquo;is PAY-142
        done?&rdquo; has an answer you can check line by line.
      </p>
    </>
  );
}
