import type { DocMeta } from '../../types';
import { DocLink, FindingRow, H2, H3, Illustration, Note, Pill, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'AI Review tab',
  summary: 'Run, read and post Ensemble\'s AI review of this pull request.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        The <Ui>AI Review</Ui> tab is where you run an AI review of the pull request, read what it found, and
        choose what to post to GitHub. The review runs on your own Claude or Codex sign-in. The number on the tab
        counts the findings that are open now. This page describes the tab; the{' '}
        <DocLink to="ai-review/overview">AI review</DocLink> section explains the review itself.
      </p>


      <H2 id="run-a-review">Run a review</H2>
      <p>
        The run buttons sit at the top right of the tab. Choose a model (or leave the default) and press the run
        button. The button has two modes, on its arrow:
      </p>
      <ul>
        <li>
          <b>
            <Ui>Review only</Ui>
          </b>
          : the review stays in Ensemble until you post it. This is the default.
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
      <ul>
        <li>
          The verdict (<Ui>Comment</Ui>, <Ui>Request changes</Ui> or <Ui>Approve</Ui>) and what is left, for example{' '}
          <Ui>1 blocker, 8 to fix, 7 for you to decide</Ui>.
        </li>
        <li>
          The review's own summary, cut to three lines behind <Ui>More</Ui>, and on a follow-up review one line on
          the earlier findings, for example <Ui>Last review’s 4 comments: 2 addressed, 2 not addressed.</Ui>
        </li>
        <li>
          One line of facts: the review switcher (<Ui>Review 2 of 2</Ui>, below), the commit it read, the model, whether
          it is posted (said once, for example <Ui>Posted automatically · 2 hours ago</Ui>), the ticket and how many of
          its criteria are met (it opens the <DocLink to="pull-request/ticket">Ticket tab</DocLink>),{' '}
          <Ui>Add tickets</Ui>, and <Ui>Design</Ui>, which opens the diagram of the change at full width. See{' '}
          <DocLink to="ai-review/design-diagrams">Design diagrams</DocLink>. The cost is behind the ⓘ beside the model.
        </li>
        <li>A thin bar, one part per group, sized by how many items each holds.</li>
      </ul>
      <H3 id="the-list">The list and the open item</H3>
      <p>
        Every item to deal with is in one list: the AI's findings, the reviewers' threads, SonarCloud issues and
        failing CI checks. Chips above it show one source at a time (<Ui>All</Ui>, <Ui>AI findings</Ui>,{' '}
        <Ui>Reviewer threads</Ui>, <Ui>SonarCloud</Ui>, <Ui>CI</Ui>), each only when that source has items. The list
        has four groups, named for what you do:
      </p>
      <ul>
        <li>
          <Ui>Blocker</Ui> (a red diamond): an open finding that blocks the merge.
        </li>
        <li>
          <Ui>To fix</Ui> (an amber triangle): open warnings, threads still to fix, serious SonarCloud issues and
          failing checks.
        </li>
        <li>
          <Ui>Your call</Ui> (a blue ring): questions, nits, threads with no judgement yet, threads the AI says do not
          hold up, and minor SonarCloud issues.
        </li>
        <li>
          <Ui>Done</Ui> (a green tick): addressed or resolved. This group starts closed.
        </li>
      </ul>
      <p>
        Each row is one line: the title, who raised it and, only when one applies, a mark such as{' '}
        <Ui>Still open</Ui>, <Ui>Partly done</Ui>, <Ui>Not posted</Ui> or <Ui>Needs a reply</Ui>. Pick a row to open
        it beside the list (under it on a narrow screen): the file, the full text and the code. A thread shows the
        reviewer's words and the AI's read apart, with <Ui>Is the comment right?</Ui> and <Ui>Is it done?</Ui>. The
        item's own buttons are under it: post, reword, copy, ignore, show it in <Ui>Changes</Ui>, open it on GitHub.
      </p>
      <p>
        The <Ui>Review chat</Ui> sits under the open item and asks about it. See{' '}
        <DocLink to="ai-review/review-chat">Review chat</DocLink>. Under the list are the CI check and SonarCloud
        sections, with their own buttons, and the pull request's reviews and actions.
      </p>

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
        label="The AI Review tab for #612: Request changes, one blocker, one to fix and one for you to decide. The blocker on paid_at is open beside the list. Sam's thread is the same issue, so the blocker's row says +1 same and the open item lists the thread under Same issue."
        caption="The verdict, the list in its groups, and the open item. The blocker and Sam's thread are one row."
      >
        <p style={{ margin: '0 0 6px' }}>
          <Pill tone="red">Request changes</Pill> <b>1 blocker, 1 to fix, 1 for you to decide</b>
        </p>
        <p style={{ margin: '0 0 8px' }} className="muted">
          Review 2 of 2 · a41c9e2 · Posted automatically · Ticket PAY-142: 2 of 4 met · Design
        </p>
        <FindingRow chip="Blocker" tone="red">
          RefundPolicy.allows() never reads paid_at <span className="muted">· +1 same · You and Priya</span>
        </FindingRow>
        <FindingRow chip="To fix" tone="amber">
          Retried refund sends a second email <span className="muted">· Still open · You</span>
        </FindingRow>
        <FindingRow chip="Your call" tone="blue">
          Unused import in policy.py <span className="muted">· You</span>
        </FindingRow>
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
          The history stays open while you move between reviews. It closes only when you close it, and Ensemble
          remembers that.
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
        <Ui>Post…</Ui> opens the composer (it starts closed). Keep or reword the findings, write or edit the summary,
        and choose the verdict. Use the preview, then post. Everything you post goes to GitHub as one review under
        your account. See <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting</DocLink>.
      </p>
      <H3>Fix what it found</H3>
      <p>
        <Ui>Fix from this review</Ui>, the main button, hands the review to the{' '}
        <DocLink to="pull-request/ai-fix-tab">AI Fix tab</DocLink>, where you choose what to fix.
      </p>

      <Note>
        The tab shows only where the AI features are on. With no Claude or Codex sign-in, the run button is
        replaced by one line that says what to set up. See <DocLink to="settings/ai">Settings → AI</DocLink>.
      </Note>
    </>
  );
}
