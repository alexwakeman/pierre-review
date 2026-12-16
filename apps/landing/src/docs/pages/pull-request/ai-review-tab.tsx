import type { DocMeta } from '../../types';
import { DocLink, FindingRow, H2, H3, Illustration, Note, Pill, Thread, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'Review tab',
  summary: 'The review threads, and Ensemble\'s AI review: run it, read it, reply and post.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        The <Ui>Review</Ui> tab holds every review thread on the pull request, and the AI review: run it, read
        what it found, and choose what to post to GitHub. The review runs on your own Claude or Codex sign-in. The
        number on the tab counts the open findings and the unresolved threads. This page describes the tab; the{' '}
        <DocLink to="ai-review/overview">AI review</DocLink> section explains the review itself. There is no separate
        Threads tab: an old link to it opens this tab.
      </p>


      <H2 id="run-a-review">Run a review</H2>
      <p>
        The run buttons sit at the top right of the tab. Press the run button, or open its arrow to choose how
        to run and which model reviews (the default is ticked). The arrow offers two modes:
      </p>
      <ul>
        <li>
          <b>
            <Ui>Review only</Ui>
          </b>
          : the review stays in Ensemble. You can still post any finding on its own. This is the default.
        </li>
        <li>
          <b>
            <Ui>Review and post</Ui>
          </b>
          : the review is posted to GitHub when it is done, under your account, following the workspace's posting
          rules.
        </li>
      </ul>
      <p>
        Once a review exists, the button reads <Ui>Re-review only</Ui> or <Ui>Re-review and post</Ui>. Ensemble
        remembers your last choice. While a review runs, the tab shows its progress and a stop button. See{' '}
        <DocLink to="ai-review/run-a-review">Run a review</DocLink>.
      </p>
      <Warning>
        <Ui>Review and post</Ui> writes to GitHub when the review finishes, without asking again. The tab says
        "Posts to GitHub when done." while it runs.
      </Warning>

      <H2 id="what-you-see">What you see</H2>
      <p>The tab has two parts: the verdict at the top, then everything the review found, as one list.</p>
      <H3 id="the-verdict">The verdict</H3>
      <p>
        The verdict is one row: the verdict (<Ui>Comment</Ui>, <Ui>Request changes</Ui> or <Ui>Approve</Ui>), what is
        left, for example <Ui>1 blocker, 8 to fix, 2 questions, 4 minor</Ui>, then <Ui>Diagram this PR</Ui> and the run
        buttons on the right. The wrench beside the run button is <Ui>Fix from this review</Ui>. Press the arrow at the
        left of the row to show the rest; Ensemble remembers whether you leave it open.
      </p>
      <ul>
        <li>
          The review's own summary, cut to two lines behind <Ui>More</Ui>.
        </li>
        <li>
          One line of facts: the review switcher (<Ui>Review 2 of 2</Ui>, below), the model, whether
          it is posted (said once, for example <Ui>Posted automatically · 2 hours ago</Ui>), on a follow-up review what
          became of the earlier findings (for example <Ui>Last review’s 4 comments: 2 addressed, 2 not addressed.</Ui>),
          and your AI usage. When the review read an older commit than the pull request&rsquo;s latest, this line says
          so. <Ui>Diagram this PR</Ui>, in the row above, opens the diagram of the change at full width. See{' '}
          <DocLink to="ai-review/design-diagrams">Design diagrams</DocLink>. The cost is behind the ⓘ beside the model.
          The ticket is not in this line: the pull request&rsquo;s <DocLink to="pull-request/ticket">Ticket tab</DocLink>{' '}
          carries it. <Ui>Add tickets</Ui> shows here only when the pull request has no ticket.
        </li>
        <li>
          Under the verdict, lines on what auto-posting did, when it did something, for example{' '}
          <Ui>Approved automatically.</Ui> or <Ui>Withdrew Ensemble&rsquo;s earlier approval.</Ui>
        </li>
      </ul>
      <H3 id="the-list">The list and the open item</H3>
      <p>
        Every item to deal with is in one list: the AI's findings, the reviewers' threads, SonarCloud issues and
        failing CI checks. When the list holds more than one source, chips above it show one source at a time (
        <Ui>All</Ui>, <Ui>AI findings</Ui>, <Ui>Reviewer threads</Ui>, <Ui>SonarCloud</Ui>, <Ui>CI</Ui>), each only
        when that source has items. With one source there are no chips. The list has six groups, in this order:
      </p>
      <ul>
        <li>
          <Ui>Blocker</Ui> (a red diamond): an open finding that blocks the merge.
        </li>
        <li>
          <Ui>To fix</Ui> (an amber triangle): open warnings and threads still to fix.
        </li>
        <li>
          <Ui>Question</Ui> (a blue ring): a finding that asks you something.
        </li>
        <li>
          <Ui>Minor</Ui> (a short grey bar): nits, findings with no severity, a bot&rsquo;s threads that are not
          major or critical, and threads the AI says do not hold up.
        </li>
        <li>
          <Ui>SonarCloud and CI</Ui> (a grey square): SonarCloud issues and failing CI checks.
        </li>
        <li>
          <Ui>Done, not resolved</Ui> (a blue dot): addressed, but the thread is still open on GitHub. This group
          starts open.
        </li>
        <li>
          <Ui>Done</Ui> (a green tick): addressed or resolved. This group starts closed.
        </li>
      </ul>
      <p>
        Each row is one line, set in under its group&rsquo;s heading: the title, who raised it and, only when one
        applies, a mark such as <Ui>Still open</Ui>, <Ui>Partly done</Ui>, <Ui>Not posted</Ui> or{' '}
        <Ui>Needs a reply</Ui>. &ldquo;Who&rdquo; names people and bots (a teammate, SonarCloud, a check), never your own
        AI review: a finding of yours has no name, and one a teammate also raised reads, for example,{' '}
        <Ui>You and Priya</Ui>. Pick a row to open it beside the list (under it on a narrow screen): the file, the full
        text and the code. On a wide screen the list and the open item are one block that reaches the bottom of the
        window, each scrolling on its own, so what is under them does not move when you pick a row. A thread shows the
        reviewer's words and the AI's read apart, with <Ui>Is the comment right?</Ui> and <Ui>Is it done?</Ui>. The
        item's own buttons are under it: post, reword, copy, ignore, show it in <Ui>Changes</Ui>, open it on GitHub.
        When every row is <Ui>Done</Ui>, nothing opens on its own: the space says <Ui>All findings addressed</Ui>.
        With no AI review and no thread yet, the list is empty and the space says <Ui>No review threads found</Ui>.
      </p>
      <p>
        The <Ui>⋯</Ui> button at the top right of the list holds <Ui>Check threads</Ui>, <Ui>Copy all</Ui>,{' '}
        <Ui>Chat about this review</Ui> and <Ui>About this list</Ui>. An open AI finding has <Ui>Add to chat</Ui> under
        its title: it pins the finding to the review chat. The chat is not on the page until you open it from the{' '}
        <Ui>⋯</Ui> menu or with <Ui>Add to chat</Ui>; it then shows under the list, at the full width of the tab. See{' '}
        <DocLink to="ai-review/review-chat">Ask about a review</DocLink>. Under the chat is the CI check, with its own
        buttons. SonarCloud has no section of its own: its issues are rows of the list, and one line under the list
        shows its result, such as <Ui>Quality gate failed</Ui>. Press{' '}
        <Ui>SonarCloud</Ui> on that line for its measures and buttons. The pull request&rsquo;s reviews and actions are on the{' '}
        <Ui>Overview</Ui> tab.
      </p>

      <H3 id="threads">Review threads</H3>
      <p>
        Every review thread on the pull request is a row of the list, from people and from bots, with or without an
        AI review. Where an AI review or a thread check judged a thread, its judgement places the row. A thread with
        no judgement goes by who wrote it: a person&rsquo;s open thread is in <Ui>To fix</Ui>; a bot&rsquo;s is in{' '}
        <Ui>To fix</Ui> when Ensemble scored it major or critical, else in <Ui>Minor</Ui>. A resolved thread is{' '}
        <Ui>Done</Ui>. <Ui>Likely addressed</Ui> on a row means a commit touched the file after the last comment;
        it is a guess. See <DocLink to="timeline/thread-states">Thread states</DocLink>.
      </p>
      <p>Open a thread to see the whole conversation, without the code. From there you can:</p>
      <ul>
        <li>
          <b>Reply.</b> The reply posts to GitHub under your account. Where the AI suggests a reply, it is under the
          thread with <Ui>Copy</Ui>.
        </li>
        <li>
          <Ui>Resolve</Ui> or <Ui>Unresolve</Ui> it on GitHub.
        </li>
        <li>
          <Ui>Show in context</Ui>: the Changes tab at the thread&rsquo;s lines (or <Ui>Show file</Ui> when the lines
          are no longer in the diff).
        </li>
        <li>
          <Ui>View thread on GitHub</Ui>.
        </li>
      </ul>
      <p>
        When several bots flagged the same line, the thread says <Ui>Also flagged on this line by</Ui> with a button
        per bot. A finding or a teammate&rsquo;s point that was posted to GitHub is one row, not two: its open item
        shows the GitHub thread in place of its own text, with <Ui>Post reminder</Ui> under it. Copy is only for a
        finding not yet posted. <Ui>Check threads</Ui>, in the list&rsquo;s <Ui>⋯</Ui> menu, asks the AI to
        judge every thread that has no current judgement. See <DocLink to="ai-review/check-threads">Check threads</DocLink>.
      </p>
      <p>
        A thread link from elsewhere in Ensemble opens this tab with the thread open. A link for one bot&rsquo;s
        threads, or for one state, shows only those, with <Ui>Show all</Ui> to see the rest.
      </p>
      <Illustration label="A thread on policy.py, Replied, with a reply from sam." caption="An open thread.">
        <Thread
          file="payments/refunds/policy.py:42"
          state="Replied"
          tone="amber"
          comments={[
            { who: 'priya', when: '2d', text: 'Refunds after 30 days should be refused.' },
            { who: 'sam', when: '1d', text: 'Good catch, I will add a check today.' },
          ]}
        />
      </Illustration>
      <Warning>
        Resolving is visible on GitHub to everyone on the pull request. Read the change before you resolve a Likely
        addressed thread.
      </Warning>

      <H3 id="same-issue">Same issue</H3>
      <p>
        One defect can reach you as several items: an AI finding and a teammate&rsquo;s thread that make the same
        point, or an earlier finding raised again. When the review links them, they are one row: the most urgent
        open item leads, with <Ui>+1 same</Ui> (or <Ui>+2 same</Ui>) beside its title. The open item lists the others
        under <Ui>Same issue</Ui>, each as what it is (<Ui>AI finding</Ui>, <Ui>Reviewer thread</Ui>,{' '}
        <Ui>SonarCloud issue</Ui> …), its title and who raised it. Press one to open its own card, with its own
        buttons.
      </p>
      <ul>
        <li>
          The verdict&rsquo;s counts and the bar count such a row once. The source chips count every item of their
          source, and <Ui>All</Ui> counts rows.
        </li>
        <li>A row is <Ui>Done</Ui> only when every item in it is.</li>
        <li>
          Ensemble links items only from the review itself: a finding and the thread it was posted as, a finding
          raised again, a point several teammates made, or the reviewer saying two items are one. A link the reviewer
          made is its reading, not a check. Ensemble never matches items by their words. The ⓘ beside{' '}
          <Ui>Same issue</Ui> says this.
        </li>
        <li>
          Failing CI checks and ticket gaps are never linked. A review made before reviewers could name links shows
          only the links its own records hold.
        </li>
      </ul>

      <Illustration
        label="The Review tab for #612: Request changes, one blocker, one to fix and one minor. The blocker on paid_at is open beside the list. Sam's thread is the same issue, so the blocker's row says +1 same and the open item lists the thread under Same issue."
        caption="The verdict, the list in its groups, and the open item. The blocker and Sam's thread are one row."
      >
        <p style={{ margin: '0 0 6px' }}>
          <Pill tone="red">Request changes</Pill> <b>1 blocker, 1 to fix, 1 minor</b>{' '}
          <span className="muted">· Diagram this PR</span>
        </p>
        <p style={{ margin: '0 0 8px' }} className="muted">
          Review 2 of 2 · Posted automatically
        </p>
        <FindingRow chip="Blocker" tone="red">
          RefundPolicy.allows() never reads paid_at <span className="muted">· +1 same · You and Priya</span>
        </FindingRow>
        <FindingRow chip="To fix" tone="amber">
          Retried refund sends a second email <span className="muted">· Still open</span>
        </FindingRow>
        <FindingRow chip="Minor">Unused import in policy.py</FindingRow>
        <FindingRow chip="Done">2</FindingRow>
        <p style={{ margin: '8px 0 0' }}>
          <b>Same issue</b> ⓘ
        </p>
        <p style={{ margin: 0 }} className="muted">
          Reviewer thread · Old orders can still be refunded · Sam
        </p>
      </Illustration>

      <H2 id="earlier-reviews">Earlier and teammates' reviews</H2>
      <p>
        Down the left of the tab runs the review history: a thin line with one dot for each review, the newest at
        the top and the one on screen filled in. Press a dot to open that review. Press the arrow above the dots (or{' '}
        <Ui>Review 2 of 2</Ui> in the line of facts) to open the history. <Ui>Latest review by each person</Ui> comes
        first: the pull request&rsquo;s latest commit and each person&rsquo;s newest outcome. Under it,{' '}
        <Ui>Reviews on this PR</Ui> lists every review, yours and your teammates', with who, the outcome, the date
        and time, the commit it reviewed and what ran it.
      </p>
      <ul>
        <li>
          The history stays open while you move between reviews. It is closed each time you come back to the tab.
        </li>
        <li>
          Pick a review to open it read-only; <Ui>Back to now</Ui> returns to the newest.
        </li>
        <li>
          On your own pull request GitHub takes only a Comment from you, so a review of yours that approved reads{' '}
          <Ui>Approve (posted as Comment)</Ui>.
        </li>
        <li>On a phone there is no room beside the tab: <Ui>Review 2 of 2</Ui> opens the history above the review.</li>
      </ul>
      <p>
        See <DocLink to="ai-review/team-reviews">Reviewing as a team</DocLink>.
      </p>

      <H2 id="post-to-github">Post to GitHub</H2>
      <p>
        A review reaches GitHub in one of three ways: <Ui>Review and post</Ui>, auto-posting, or one finding at a
        time with that finding&rsquo;s own <Ui>Post</Ui>. There is no composer for a whole review. See{' '}
        <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting</DocLink>.
      </p>
      <H3>Fix what it found</H3>
      <p>
        <Ui>Fix from this review</Ui>, the wrench beside the run button, hands the review to the{' '}
        <DocLink to="pull-request/ai-fix-tab">AI Fix tab</DocLink>, where you choose what to fix.
      </p>

      <Note>
        With the AI features off, the tab still lists the threads, SonarCloud issues and the pull request&rsquo;s
        reviews, with no run button. With no Claude or Codex sign-in, the run button is replaced by one line that
        says what to set up. See <DocLink to="settings/ai">Settings → AI</DocLink>.
      </Note>
    </>
  );
}
