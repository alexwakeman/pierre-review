import type { DocMeta } from '../../types';
import { DocLink, H2, H3, Illustration, Note, Pill, SettingsRow, Steps, Toggle, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'AI review settings',
  summary: 'Auto review and related repositories for each workspace.',
};

function AutoReviewPicture(): JSX.Element {
  return (
    <Illustration
      label="The Auto review settings: Review new PRs automatically on, Claude + Codex chosen, Post to GitHub chosen."
      caption="The first rows of Auto review for one workspace."
    >
      <SettingsRow label="Review new PRs automatically" hint="Only PRs opened after you turn this on." control={<Toggle on />} />
      <SettingsRow label="Auto reviews use" control={<Pill tone="blue">Claude + Codex</Pill>} />
      <SettingsRow label="When an auto review finishes" control={<Pill tone="blue">Post to GitHub</Pill>} />
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        The <Ui>AI review</Ui> tab holds two settings for the current workspace: <Ui>Auto review</Ui>, which reviews
        new pull requests without anyone pressing a button, and <Ui>Related repos</Ui>, which lets a review read code
        in the repositories a change depends on. Each workspace has its own settings. What a review does is explained
        in <DocLink to="ai-review/overview">AI review</DocLink>; this page lists the switches. A{' '}
        <DocLink to="settings/team-config">team config</DocLink> can set them as starting settings.
      </p>

      <H2 id="auto-review">Auto review</H2>
      <p>
        When <Ui>Review new PRs automatically</Ui> is on, Ensemble reviews each new pull request a person
        opens in this workspace, with the provider chosen under <Ui>Auto reviews use</Ui>. It is off until you turn it on.
      </p>
      <AutoReviewPicture />
      <ul>
        <li>Only pull requests a person opens after you turn it on are reviewed. Pull requests opened by bots are skipped.</li>
        <li>Drafts wait until they are marked ready.</li>
        <li>
          A reviewed pull request is reviewed again when new commits are pushed, or when a person or a review bot adds
          review comments. Ensemble&rsquo;s own comments never start a review, and neither does a commit an AI fix
          pushed: Ensemble already reviewed it before the push. Pushes and comments that arrive close
          together wait until the pull request has been quiet for 5 minutes (20 minutes at most).
        </li>
        <li>
          Auto runs stop for the day when Ensemble&rsquo;s daily AI quota is used. <Ui>Change quota</Ui> opens{' '}
          <DocLink to="settings/ai-usage-and-spend#spend-budget">AI spend</DocLink>. Reviews you start yourself are
          not limited.
        </li>
      </ul>
      <p>
        More on how auto review decides when to run: <DocLink to="ai-review/auto-review">Auto review</DocLink>.
      </p>

      <H3 id="status-on-github">Status on GitHub</H3>
      <p>
        Each auto review puts a status on the pull request&rsquo;s latest commit, such as <Ui>ensemble/review-claude</Ui>.
        A teammate&rsquo;s Ensemble then skips a commit someone is already reviewing with the same provider. This is
        always on. Without write access to the repository, Ensemble reviews without a status.
      </p>
      <Warning>Do not make <Ui>ensemble/</Ui> statuses required checks. A pending status would block merges.</Warning>

      <H3>Auto reviews use</H3>
      <p>
        <Ui>Claude + Codex (the default)</Ui> runs both providers on the same commit at the same time, each on its own,
        then merges them into one review. The other choice (for example <Ui>Claude only</Ui>) runs the default provider only. If only one provider is
        signed in, that one runs alone. See <DocLink to="ai-review/claude-and-codex">Claude and Codex together</DocLink>.
      </p>
      <p>
        <Ui>When Claude and Codex disagree</Ui> sets how one verdict is reached:
      </p>
      <ul>
        <li>
          <Ui>Strict: approve only if both approve</Ui> (the default).
        </li>
        <li>
          <Ui>Relaxed: approve if one approves and the other raises nothing that blocks</Ui>.
        </li>
      </ul>
      <p>Either way, if one asks for changes, Ensemble does not approve.</p>

      <H2 id="posting">What happens when a review finishes</H2>
      <p>
        <Ui>When an auto review finishes</Ui> has two choices:
      </p>
      <ul>
        <li>
          <Ui>Keep it in Ensemble</Ui>: read it in the AI Review tab and post it yourself if you want.
        </li>
        <li>
          <Ui>Post to GitHub</Ui> (on by default): as soon as it finishes. Reviews you start yourself post only when you
          choose <Ui>Review and post</Ui>.
        </li>
      </ul>
      <Warning title="Posts are made as you">
        Ensemble posts with your GitHub account, as one review. On GitHub it counts as your review. Nothing is posted twice,
        and merged, closed and draft pull requests, and pull requests opened by bots, are never posted on.
      </Warning>
      <H3>Which PRs</H3>
      <ul>
        <li>
          <Ui>Your own PRs, and PRs you are asked to review or have reviewed or commented on</Ui> (the default).
        </li>
        <li>
          <Ui>Every PR auto review covers</Ui>.
        </li>
      </ul>
      <p>A review request to a team does not make a pull request yours: Ensemble does not know which teams you are in.</p>
      <H3>What to post</H3>
      <p>Tick what goes into the posted review. Ticked by default unless marked:</p>
      <ul>
        <li>
          <Ui>Blockers</Ui>, <Ui>Warnings</Ui>
        </li>
        <li>
          <Ui>Nits</Ui> (off by default)
        </li>
        <li>
          <Ui>Questions, on the line they ask about where possible</Ui>
        </li>
        <li>
          <Ui>CI failure reasons, in one PR comment</Ui>
        </li>
        <li>
          <Ui>SonarCloud issues</Ui>: on the lines they flag where possible, the rest in the review&rsquo;s summary
        </li>
        <li>
          <Ui>Story gaps, on the PR they belong to</Ui>
        </li>
        <li>
          <Ui>Work the story did not ask for</Ui> (off by default)
        </li>
      </ul>

      <H2 id="approve">Approve or request changes</H2>
      <p>
        With <Ui>Approve or request changes for me</Ui> on (the default), a posted review may approve or request
        changes instead of only commenting. It approves only with no blockers or warnings, only when your last review
        was a comment, and never on your own pull requests. When it does not approve, it says why, once per commit.
      </p>
      <ul>
        <li>
          <Ui>Approve</Ui>: tick <Ui>High impact PRs</Ui>, <Ui>Medium impact PRs</Ui> and <Ui>Low impact PRs</Ui>. Only
          <Ui>Low impact PRs</Ui> is ticked by default.
          Impact is the blast radius chip. A pull request at an impact you untick gets a comment-only review, and its
          "Not approved" line gives the chip's reasons, size included. A pull request whose impact Ensemble could not
          measure counts as High. See{' '}
          <DocLink to="settings/pull-requests">Pull requests</DocLink>.
        </li>
        <li>
          <Ui>Approve with open findings</Ui>: <Ui>Only when nothing is left open</Ui>, <Ui>When only nits are left</Ui>
          , or <Ui>When only nits and questions are left</Ui> (the default). Open blockers or warnings always stop an
          approval.
        </li>
      </ul>
      <p>
        More detail: <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting to GitHub</DocLink>.
      </p>

      <H2 id="resolving">Resolving threads</H2>
      <ul>
        <li>
          While posting is on, when a later auto review finds a posted comment fixed, Ensemble replies and resolves its
          thread. This is always on.
        </li>
        <li>
          <Ui>Resolve my Ensemble threads when addressed</Ui> (on by default): on your own pull requests, drafts too, when
          any review you run finds one of your Ensemble&rsquo;s comments fixed, Ensemble replies &ldquo;Addressed in&rdquo; and
          the commit, then resolves the thread. It never touches a person&rsquo;s thread or a teammate&rsquo;s Ensemble
          thread.
        </li>
      </ul>
      <H3>Teammates&rsquo; Ensemble &ldquo;changes requested&rdquo;</H3>
      <p>
        When a teammate&rsquo;s Ensemble posted &ldquo;changes requested&rdquo;, every point is fixed at the latest commit
        and your own review finds no blocker, your Ensemble dismisses that review and posts its own. This is always on.
        Whether your review approves is still decided by <Ui>Approve or request changes for me</Ui> and the impact
        boxes. A review someone wrote by hand is never dismissed. See{' '}
        <DocLink to="ai-review/team-reviews#lifting-changes-requested">Reviewing as a team</DocLink>.
      </p>

      <H2 id="auto-fix">Auto AI Fix</H2>
      <p>
        <Ui>Auto AI Fix on your own PRs</Ui> (off by default) prepares one AI Fix after an auto review of a pull
        request you opened. It runs only after an auto review, so it is off while auto review is off. Other
        people&rsquo;s pull requests are never fixed automatically. At most 3 auto fixes run per pull request a day,
        and none while a fix is running or waiting to be pushed.
      </p>
      <ul>
        <li>
          <Ui>Always include</Ui>: choose what the fix works on: <Ui>Merge conflicts with the base branch</Ui> (off by
          default), <Ui>Ensemble&rsquo;s findings</Ui> (from Claude, Codex or both), earlier findings not fixed yet,{' '}
          <Ui>Threads my agent says to fix</Ui>, threads nobody has answered, CI failure reasons, SonarCloud issues, and
          style bot comments (off by default).
        </li>
        <li>
          With <Ui>Merge conflicts with the base branch</Ui> ticked, a pull request that conflicts with its base is
          merged first. Ensemble checks the merge before any push: two parents and no conflict markers left. A merge that
          fails the check is never pushed.
        </li>
        <li>
          <Ui>Push automatically</Ui> (off by default): pushes a finished fix to the pull request&rsquo;s branch. It is
          not built or tested first. With it off, the fix waits in the AI Fix tab until you press <Ui>Push</Ui>.
        </li>
      </ul>
      <p>
        See <DocLink to="ai-fix/push-and-auto-fix">Push the fix, and auto fix</DocLink>.
      </p>

      <H2 id="diagrams">Design diagrams</H2>
      <p>
        <Ui>Draw a design diagram after each review</Ui> draws a design diagram after every review. Turning it off saves
        about a third of the review&rsquo;s AI usage. See <DocLink to="ai-review/design-diagrams">Design diagrams</DocLink>
        .
      </p>

      <H2 id="review-effort">Review effort</H2>
      <p>
        <Ui>Review effort</Ui> sets how hard every review of this workspace&rsquo;s pull requests thinks, from{' '}
        <Ui>low</Ui> to <Ui>max</Ui>. <Ui>Each person&rsquo;s setting</Ui>, the default, uses the level in{' '}
        <DocLink to="settings/ai">Settings → AI</DocLink>. It never picks which AI runs.
      </p>

      <H2 id="story-checks-read-every-repository">Story checks read every repository</H2>
      <p>
        <Ui>Story checks read every repository</Ui> is on by default. A story check then also reads this
        workspace&rsquo;s repositories that have no pull request on the ticket, at their default branch: your related
        repositories first, then the rest by name, at most 12. It also reads open pull requests in related
        repositories that are on the same branch as a pull request on the ticket but are not linked to it. See{' '}
        <DocLink to="story-checks/overview#code-outside-the-ticket">Code outside the ticket</DocLink>.
      </p>
      <p>Turn it off to check only the ticket&rsquo;s own pull requests.</p>

      <H2 id="related-repos">Related repos</H2>
      <p>
        When a change in one repository depends on another (a front end and its API, for example), link them. When AI
        Review checks a pull request in one repository, it can then also read the code in its related repositories. A
        link works both ways.
      </p>
      <Steps>
        <li>
          Under <Ui>Related repos</Ui>, select a repository.
        </li>
        <li>Select each repository its reviews should also read. Arrows show the links of the selected repository.</li>
      </Steps>
      <p>From each related repository, the review reads the first of these that exists:</p>
      <ol>
        <li>an open pull request on a branch with the same name;</li>
        <li>an open pull request that names the same ticket, such as PAY-142;</li>
        <li>a branch with the same name, with no pull request;</li>
        <li>the default branch, for reference.</li>
      </ol>
      <Note>
        Only deep reviews read related repositories, and only a few per review. Moving a repository to another
        workspace removes its links.
      </Note>
      <p>
        Without related repositories or a tracker, a review still looks on GitHub for the matching pull request in
        another repository: one with the same branch name, one this pull request links to, or one with the same ticket
        key. It can also open other pull requests and files in your organisation&rsquo;s repositories while it works,
        and says what it searched when it finds nothing.
      </p>
    </>
  );
}
