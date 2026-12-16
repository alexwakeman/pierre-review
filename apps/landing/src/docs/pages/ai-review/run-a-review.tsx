import type { DocMeta } from '../../types';
import {
  Btn,
  Chip,
  DocLink,
  FindingRow,
  H2,
  H3,
  Illustration,
  Note,
  Steps,
  Tip,
  Toolbar,
  Ui,
  Warning,
  } from '../../kit';

export const meta: DocMeta = {
  title: 'Run a review',
  summary: 'Start a review, pick the provider and model, and read the findings.',
};

function RunControls(): JSX.Element {
  return (
    <Illustration
      label="The top of the Review tab before any review: No AI review yet, and a split button that reads Review only, with a caret that offers Review and post and the model, Claude + Codex ticked."
      caption="The run button: press Review only, or open the caret for Review and post or another model."
    >
      <p>
        <b>No AI review yet</b>
      </p>
      <Toolbar>
        <Btn tone="go">Review only ▾</Btn>
      </Toolbar>
      <FindingRow chip="Review only">Kept in Ensemble</FindingRow>
      <FindingRow chip="Review and post">Posts to GitHub when done</FindingRow>
      <FindingRow chip="Model">Claude + Codex ✓</FindingRow>
    </Illustration>
  );
}

function RunningLine(): JSX.Element {
  return (
    <Illustration
      label="A review in progress: the status line says Reviewing, then a Stop button."
      caption="While a review runs: what it is doing, and how long it has taken."
    >
      <Toolbar>
        <span>Reviewing · 2 min</span>
        <Btn>Stop</Btn>
      </Toolbar>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        You start a review from the pull request's <Ui>Review</Ui> tab. You choose who reviews and whether the
        result stays in Ensemble or goes to GitHub when it is done. This page walks through one review from start to
        post.
      </p>

      <H2 id="before-you-start">Before you start</H2>
      <ul>
        <li>
          AI must be on for this machine and you must be signed in to Claude, Codex or both. If something is missing,
          the <Ui>Review</Ui> tab shows one line in place of the Run button that says what to do. See{' '}
          <DocLink to="settings/ai">Settings → AI</DocLink>.
        </li>
        <li>
          The first time, Ensemble downloads the AI runtimes in the background. Signing in is the only step for you.
        </li>
      </ul>

      <H2 id="start-a-review">Start a review</H2>
      <RunControls />
      <Steps>
        <li>
          Open the pull request and choose the <Ui>Review</Ui> tab.
        </li>
        <li>
          At the top right of the tab, open the caret beside the run button. Under <Ui>Model</Ui> it lists each
          signed-in provider's models, most thorough first, for example <Ui>Claude Opus 5.5 (most thorough)</Ui>; the
          one ticked runs. With both Claude and Codex signed in, <Ui>Claude + Codex</Ui> is last in the list and is the
          default.
        </li>
        <li>
          Press <Ui>Review only</Ui> to keep the result in Ensemble. To post it when it finishes, open the caret beside
          the button and choose <Ui>Review and post</Ui>. The button remembers your last choice.
        </li>
      </Steps>
      <Warning>
        <Ui>Review and post</Ui> posts the review to GitHub under your account when it is done, the same way an
        automatic review posts: one review, with your workspace's rules for what is posted and which verdict is
        allowed. The workspace's auto-post switch does not need to be on. See{' '}
        <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting to GitHub</DocLink>.
      </Warning>
      <Tip>
        You can also start a review from <Ui>Open pull requests</Ui>, without opening the pull request: the{' '}
        <Ui>Review</Ui> button in the side panel, or <Ui>Start review</Ui> in a row's right-click menu. See{' '}
        <DocLink to="open-pull-requests/ai-review-column">The AI review column</DocLink>.
      </Tip>

      <H2 id="while-it-runs">While it runs</H2>
      <RunningLine />
      <p>
        A status line says what the reviewer is doing (for example <Ui>Fetching the diff</Ui>,{' '}
        <Ui>Cloning the worktree</Ui>, <Ui>Reviewing</Ui>, <Ui>Saving findings</Ui>) and how long it has taken. Under
        it, a short log shows what the reviewer is reading. When it finishes, the tokens it used and its cost are
        behind the ⓘ beside the review's summary. Ensemble charges nothing.
      </p>
      <p>
        Press <Ui>Stop</Ui> to end the run. You can leave the tab or open another pull request while it runs. A
        Claude + Codex review says which half is running, then <Ui>Merging the two reviews…</Ui> at the end.
      </p>
      <Note>
        If a teammate's Ensemble is already reviewing the same commit with the same model, the tab names them. Your
        review still goes ahead. See <DocLink to="ai-review/team-reviews">Reviewing as a team</DocLink>.
      </Note>

      <H2 id="read-the-findings">Read the findings</H2>
      <p>
        The finished review opens with its verdict and what is left, for example{' '}
        <Ui>1 blocker, 2 to fix, 1 question, 2 minor</Ui>, then the review's summary and one line of facts: the
        commit it read, the model and the effort. Under it, every finding is a row in one list, in groups:{' '}
        <Ui>Blocker</Ui>, <Ui>To fix</Ui>, <Ui>Question</Ui>, <Ui>Minor</Ui>, <Ui>SonarCloud and CI</Ui>,{' '}
        <Ui>Done, not resolved</Ui> and <Ui>Done</Ui>. The list also holds the reviewers'
        threads, SonarCloud issues and failing checks. See{' '}
        <DocLink to="pull-request/ai-review-tab#the-list">The list and the open item</DocLink>.
      </p>
      <p>
        Pick a row to open it beside the list. The open finding names its file and line, says what is wrong and why,
        shows the code, and may carry a suggested change. Under it you can:
      </p>
      <ul>
        <li>
          <Ui>Reword</Ui> it. Your wording is what posts; the reviewer's stays beside it. After a reword the button
          reads <Ui>Edit wording</Ui>.
        </li>
        <li>
          <Ui>Ignore</Ui> it, so it is left out of what Ensemble posts and out of AI Fix.
        </li>
        <li>
          <Ui>Copy</Ui> it as Markdown. <Ui>Copy all</Ui>, in the list&rsquo;s <Ui>⋯</Ui> menu, copies every finding you kept.
        </li>
        <li>
          Press <Ui>Add to chat</Ui>, under its title, to ask about it in <Ui>Chat about this review</Ui>, which opens
          under the list. See <DocLink to="ai-review/review-chat">Ask about a review</DocLink>.
        </li>
        <li>
          Show it in the <Ui>Changes</Ui> tab, or open the line on GitHub.
        </li>
        <li>
          Post it alone with <Ui>Post as comment</Ui> (on its line) or <Ui>Post as PR comment</Ui> (when it has no
          line). Once posted, the finding links to it on GitHub, and it cannot be posted twice.
        </li>
      </ul>
      <p>
        On a pull request that was reviewed before, the earlier findings are rows in the same list: still open ones
        in their group, marked <Ui>Still open</Ui> or <Ui>Partly done</Ui>, the rest under <Ui>Done</Ui>, each with
        one line on how it was dealt with. See <DocLink to="ai-review/follow-ups">Follow-up reviews</DocLink>.
      </p>

      <H2 id="post-your-review">Post your review</H2>
      <p>A review reaches GitHub in one of three ways:</p>
      <ul>
        <li>
          Run it with <Ui>Review and post</Ui>: it posts as one review when it finishes, under your account.
        </li>
        <li>
          Switch on auto review with posting: see <DocLink to="ai-review/auto-review">Auto review</DocLink>.
        </li>
        <li>
          Post one finding at a time, with its own <Ui>Post as comment</Ui> or <Ui>Post as PR comment</Ui> (above).
        </li>
      </ul>
      <p>
        There is no button that posts a whole <Ui>Review only</Ui> review afterwards. What auto-posting did, for
        example <Ui>Approved automatically.</Ui>, shows under the verdict. See{' '}
        <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting</DocLink>.
      </p>
      <Note>
        GitHub never lets the author of a pull request approve it or request changes on it. On your own pull request,
        a review posts as a comment.
      </Note>

      <H2 id="run-it-again">Run it again</H2>
      <p>
        After new commits, the facts line says how far behind the review is (for example <Ui>2 newer commits</Ui>) and
        the run button becomes the main action again, labelled <Ui>Re-review only</Ui> or{' '}
        <Ui>Re-review and post</Ui>. A re-review follows up the earlier findings rather than starting over.
      </p>
      <p>
        If you run a review on a commit that already has one, Ensemble says <Ui>This commit is already reviewed.</Ui> and
        asks you to press <Ui>Run anyway</Ui> or <Ui>Cancel</Ui>.
      </p>
      <H3>Earlier reviews</H3>
      <p>
        The review history runs down the left of the tab, one dot for each review. Open it with the arrow above the
        dots, or with <Ui>Review 2 of 2</Ui> in the facts line: <Ui>Reviews on this PR</Ui> lists every review, yours,
        automatic ones and your teammates' posted reviews, with the verdict, date and commit of each. Pick one to read
        it; the history stays open until you close it or leave the tab. Only the latest review can be edited and posted; an earlier one is read-only, and{' '}
        <Ui>Back to now</Ui> returns to the latest.
      </p>

      <H2 id="effort">Effort</H2>
      <p>
        <Ui>Settings → AI</Ui>, <Ui>Review</Ui>, sets each vendor&rsquo;s model and effort:{' '}
        <Ui>Default</Ui>, <Ui>Low</Ui>, <Ui>Medium</Ui>, <Ui>High</Ui>, <Ui>Extra high</Ui> and <Ui>Max</Ui>. Higher
        effort reads more and finds more, and uses more of your subscription or costs more. The run menu opens on it and
        can pick another model for one run; the effort stays.
      </p>
      <ul>
        <li>
          It reaches every review: AI Review, the CI review, the story check, Check threads and Implement story&rsquo;s
          review rounds. AI Fix and Implement story have their own blocks.
        </li>
        <li>In a Claude + Codex review, each half runs at its own vendor&rsquo;s model and effort.</li>
        <li>
          <Ui>Default</Ui> runs Claude at medium and Codex at high on its most thorough model.
        </li>
        <li>
          A quick review of a small change can run one level lower, but never below what <Ui>Default</Ui> would use
          unless you pick a lower level.
        </li>
        <li>Each review shows the effort it used beside its model, for example "Claude Opus 5.5 · high".</li>
      </ul>
    </>
  );
}
