import type { DocMeta } from '../../types';
import { Btn, Chip, Diff, DocLink, FindingRow, H2, H3, Illustration, Note, Steps, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'Fix a pull request with AI Fix',
  summary: 'Pick what to fix, let an agent work in a sandbox, check the diff, then push it.',
};

function FixPicture(): JSX.Element {
  return (
    <Illustration
      label="The AI Fix tab of pull request 612 after a fix. The steps Choose, Setup, Plan (skipped), Fix and Check are done; Push is ready. The headline says 1 of 1 fixed. The blocker on paid_at is under Fixed, beside the diff of refunds/policy.py. The push bar at the foot has the commit message, Send to the PR's branch, and Push."
      caption="A finished fix: the steps, what was fixed beside the diff, and the push bar."
      title="#612 Partial refunds"
      meta="AI Fix"
    >
      <p>
        <Chip tone="green">✓ Choose · 1 item</Chip> <Chip tone="green">✓ Setup · done</Chip> <Chip>Plan · skipped</Chip> <Chip tone="green">✓ Fix · 1 turn</Chip>{' '}
        <Chip tone="green">✓ Check · 42 pass</Chip> <Chip tone="blue">Push · ready</Chip>
      </p>
      <p>
        <b>1 of 1 fixed</b>
      </p>
      <FindingRow chip="Fixed" tone="green">
        F1 RefundPolicy.allows() never reads paid_at
      </FindingRow>
      <Diff
        file="refunds/policy.py"
        lines={[
          { k: '-', t: '    return order.status == "paid"' },
          { k: '+', t: '    if now() - order.paid_at > REFUND_WINDOW:' },
          { k: '+', t: '        return False' },
          { k: '+', t: '    return order.status == "paid"' },
        ]}
      />
      <p>
        <Chip>Commit message: fix(refunds): refuse refunds after 30 days</Chip> <Chip>Send to: The PR’s branch</Chip>{' '}
        <Btn tone="go">Push</Btn>
      </p>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        AI Fix turns review findings, open threads, failing checks and merge conflicts into a change you can push. An
        agent (Claude Code or Codex) works in a sandbox on your computer, with a copy of the code, and can run the
        project's own tests. You watch it work, read what it changed, and push the result to the pull request's
        branch. Nothing leaves your computer until you press <Ui>Push</Ui>.
      </p>

      <H2 id="before-you-start">Before you start</H2>
      <ul>
        <li>
          <b>An AI review.</b> A fix starts from a finished AI review of the pull request. With none, the tab says so
          and offers <Ui>Open AI Review</Ui>. The exception: a finished CI check can start a fix of its failures on its
          own. See <DocLink to="ai-fix/what-to-fix">Choose what to fix</DocLink>.
        </li>
        <li>
          <b>A container runtime</b>, such as Docker or Colima, on this computer. With none, the tab shows one line with{' '}
          <Ui>How to set up</Ui>. See <DocLink to="integrations/sandbox-runtimes">Docker and microsandbox</DocLink>.
        </li>
        <li>
          <b>AI signed in</b>: Claude Code or Codex. See <DocLink to="settings/ai">Settings → AI</DocLink>.
        </li>
      </ul>

      <H2 id="start-a-fix">Start a fix</H2>
      <Steps>
        <li>
          Open the pull request and choose the <Ui>Fix</Ui> tab. You can also press{' '}
          <Ui>Fix from this review</Ui> on the <Ui>Review</Ui> tab, or <Ui>Fix with AI</Ui> beside a CI check.
        </li>
        <li>
          Under <Ui>Choose what to fix</Ui>, tick the items the agent should work on, or press a preset:{' '}
          <Ui>All</Ui>, <Ui>Blocker and To fix</Ui> or <Ui>None</Ui>. Pick a row to read it on the right.
        </li>
        <li>
          The <Ui>Model</Ui> menu opens on <DocLink to="settings/ai#ai-fix">Settings → AI → AI Fix</DocLink>. Pick
          another model for this fix if you want to.
        </li>
        <li>
          Optionally tick <Ui>Plan first</Ui> to talk the fix through before any code changes. See{' '}
          <DocLink to="ai-fix/plan-first">Plan first</DocLink>.
        </li>
        <li>
          Press <Ui>Start fix</Ui>, in the bar under the list. It starts at once.
        </li>
      </Steps>

      <H2 id="the-steps">The steps</H2>
      <p>
        A bar of six steps heads the tab: <Ui>Choose</Ui>, <Ui>Setup</Ui>, <Ui>Plan</Ui>, <Ui>Fix</Ui>,{' '}
        <Ui>Check</Ui> and <Ui>Push</Ui>. Each says whether it is done, under way or waiting, with one short fact, for
        example <Ui>16 items</Ui> or <Ui>1 turn</Ui>. <Ui>Setup</Ui> is under way while Ensemble makes the sandbox.{' '}
        <Ui>Plan</Ui> reads <Ui>skipped</Ui> when <Ui>Plan first</Ui> was off.
        Beside the bar, one control holds the run's details: the model, the effort, what it used, and the{' '}
        <Ui>Repositories</Ui>, <Ui>Services</Ui>, <Ui>Network</Ui> and <Ui>Spend</Ui> panels. <Ui>Resume</Ui>,{' '}
        <Ui>Discard</Ui> and <Ui>New fix</Ui> sit there too, when they apply.
      </p>

      <H2 id="watch-it-work">Watch it work</H2>
      <p>
        The tab first says <Ui>Setting up the sandbox.</Ui>, then <Ui>The agent is fixing and testing.</Ui> A headline
        says what runs, for example <Ui>Fixing 16 items · turn 2</Ui>. Under it, <Ui>Now</Ui> lists the last few things
        the agent did.
      </p>
      <p>
        Below that, every item you asked for sits in one group, and moves as the agent says how it goes:{' '}
        <Ui>Working on</Ui>, <Ui>Fixed</Ui>, <Ui>Left on purpose</Ui> (with the agent&rsquo;s reason) or{' '}
        <Ui>Waiting</Ui> (nothing said yet). <Ui>Left out</Ui> holds items that did not fit. Once the agent has said
        something, the headline counts it, for example <Ui>Fixing 16 items · 3 fixed, 1 left on purpose</Ui>. The
        list updates by itself, and a reload or a second window shows the same.
      </p>
      <Illustration
        label="A fix of three items while it runs: one under Working on, one under Fixed, one under Waiting. The headline says Fixing 3 items, 1 fixed."
        caption="While it runs: each item where the agent says it is."
      >
        <p>
          <b>Fixing 3 items · 1 fixed</b>
        </p>
        <FindingRow chip="Working on" tone="blue">
          T1 Old orders can still be refunded
        </FindingRow>
        <FindingRow chip="Fixed" tone="green">
          F1 RefundPolicy.allows() never reads paid_at
        </FindingRow>
        <FindingRow chip="Waiting">S1-AC3 No refunds after 30 days</FindingRow>
      </Illustration>
      <Note>
        This is what the agent says while it works, not a checked result. Its report at the end is the record and
        replaces it. The ⓘ beside the first group says so.
      </Note>
      <p>While it works you can:</p>
      <ul>
        <li>
          Press <Ui>Stop</Ui> to stop the current turn. The sandbox stays, with the work so far.
        </li>
        <li>
          Press <Ui>Show terminal</Ui> for every step: the files it reads and edits and the commands it runs.
        </li>
        <li>
          Ask for more in the message box. Each message is another build turn in the same session; the agent may edit
          and test again, and rewrites its report for the whole change.
        </li>
      </ul>

      <H2 id="read-the-result">Read the result</H2>
      <FixPicture />
      <p>
        When it is done, the headline says how many items were fixed, for example{' '}
        <Ui>1 of 16 fixed · 1 left on purpose, 14 with nothing reported</Ui>. Under it, every item you asked for is in
        one group:
      </p>
      <ul>
        <li>
          <Ui>Fixed</Ui>: a change the agent made covers it.
        </li>
        <li>
          <Ui>Left on purpose</Ui>: the agent left it alone, and says why.
        </li>
        <li>
          <Ui>Nothing reported</Ui>: the agent said nothing about it. The diff may still touch it.
        </li>
        <li>
          <Ui>Left out</Ui>: it did not fit in one fix, so the agent was not given it.
        </li>
      </ul>
      <p>
        When a fix ends with no report for an item (you pressed <Ui>Stop</Ui>, the run failed, or the report does not
        name it), what the agent said during the run fills that item in: it shows under <Ui>Fixed</Ui> or{' '}
        <Ui>Left on purpose</Ui> with <Ui>Said during the run</Ui> under it, and one line under the list, for
        example <Ui>No report for 2 items: shown as said during the run.</Ui> The headline does not count these as
        fixed: it names them apart, for example <Ui>1 of 16 fixed · 2 as said during the run</Ui>. An item the agent
        was still working on, with no later word, reads <Ui>Nothing reported</Ui>. A stopped or failed fix keeps
        this list, without the diff.
      </p>
      <p>
        The diff is beside the list. Pick a fixed item to see only its files; an item with no change says so. Under
        them, the test results and <Ui>The work</Ui>: a short entry per turn, with <Ui>Open the log</Ui> for the full
        terminal. Edits the agent made in other repositories of the workspace are listed as left out: only the pull
        request's repository is ever pushed. <Ui>Fix the 14 next</Ui> opens the list again with only the items that
        have no outcome ticked.
      </p>
      <Note>
        The groups are the agent's own account. The diff is what actually changed. Read the diff before you push.
      </Note>

      <H2 id="push-or-discard">Push or discard</H2>
      <p>
        Before <Ui>Push</Ui> shows, Ensemble reviews the fix and the agent answers the review, for a few rounds. See{' '}
        <DocLink to="ai-fix/push-and-auto-fix#review-rounds">Review rounds before the push</DocLink>.
      </p>
      <p>
        The push bar at the foot of the tab shows the commit message, and under <Ui>Send to</Ui> where it goes:{' '}
        <Ui>The PR’s branch</Ui>, or <Ui>New branch + pull request</Ui> with a branch name filled in that you can
        change. When the pull request's branch cannot take it, the bar says why, for example{' '}
        <Ui>The PR head is a fork you cannot push to.</Ui> <Ui>Push</Ui> sends the change as one commit.{' '}
        <Ui>Discard</Ui>, beside the steps, removes the sandbox and pushes nothing. See{' '}
        <DocLink to="ai-fix/push-and-auto-fix">Push the fix, and auto fix</DocLink>.
      </p>
      <Warning>
        The fix is pushed as it is. Ensemble reviews it but does not build or test it again before the push; the agent's
        own test runs in the sandbox are the only ones. Your CI runs on the pushed commit as usual.
      </Warning>

      <H2 id="the-sandbox">The sandbox</H2>
      <p>The sandbox is a container on your computer, made for this fix and removed after it.</p>
      <ul>
        <li>
          It holds the pull request's repository, at the pull request's latest commit, and the workspace's other
          repositories, read only at their default branch, so the agent can check code that calls or serves the pull
          request. A repository with another open pull request of the same ticket is at that pull request&rsquo;s
          latest commit instead, so the agent sees the change that is not merged yet. At most 12 repositories: the pull request's own, the ones of its ticket's other pull requests, your
          related repositories, then the rest by name. The session names the ones it did not load.{' '}
          <Ui>Settings → Sandbox → AI Fix reads every repository</Ui> (on by default) turns this off: then only the
          pull request's repository and its ticket's come. A dependency fix always gets the short list.
        </li>
        <li>
          When the workspace has reference documents, the relevant sections come in too, read only: the ticket's own
          choice, else the whole library when it is small, else the sections that best match the pull request's words
          and changed files.
        </li>
        <li>
          Only the pull request's repository is pushed. A change the agent makes in another repository is shown under{' '}
          <Ui>Left out</Ui> and never pushed.
        </li>
        <li>
          The agent has a shell there, so it can run the project's own tests, lint and type checks, and start the
          services you picked for integration tests (<Ui>Settings → Sandbox</Ui>).
        </li>
        <li>
          It has no GitHub credentials and no way to change your own files. The only way out to the network is Ensemble's
          allow-list. A blocked host shows in the <Ui>Network</Ui> panel, where you can allow it.
        </li>
        <li>
          A session with nothing to do closes after an hour. Its changes are kept, and <Ui>Resume</Ui> starts it again.
        </li>
      </ul>
      <H3>Sharing the computer with Implement story</H3>
      <p>
        AI Fix and Implement story use the same sandboxes: up to four open sessions on this computer, and up to three
        building at once. One fix runs per pull request. When every sandbox is busy, a fix waits in line and starts by
        itself when one frees; the <Ui>Fix</Ui> tab shows its place, with <Ui>Cancel</Ui>. To make room, a fix
        session of yours that has done nothing for a minute is closed; its changes are kept, and <Ui>Resume</Ui> goes
        on. See{' '}
        <DocLink to="security/ai-and-the-sandbox">AI and the sandbox</DocLink> for the full safety story.
      </p>
      <H3 id="one-ticket-at-a-time">Pull requests of the same ticket</H3>
      <p>
        A fix reads the other open pull requests of its ticket that are in another repository. Fixes of those pull
        requests take turns, so no fix works from another pull request&rsquo;s old code. While a fix of #12 runs, a fix
        that reads #12 waits, and the tab says <Ui>Waiting for the fix of #12 (same ticket).</Ui> It starts by itself
        when the fix of #12 is built, stopped or failed. <Ui>Start now</Ui> starts your fix at once, with #12 as it is
        now. <Ui>Start fix</Ui> after <Ui>Plan first</Ui> waits the same way. Automatic fixes always wait.
      </p>
      <ul>
        <li>
          When the other pull request has a finished fix you have not pushed, the sandbox shows its repository with
          that fix applied, read only. The session names it <Ui>PR #12&rsquo;s head plus its AI Fix not pushed yet</Ui>.
          If that pull request changed since its fix was made, the fix is not applied, and the session says so.
        </li>
        <li>
          When the other pull request changes after your fix is built, the tab says{' '}
          <Ui>#12 changed after this fix was built.</Ui> A new fix of #12 built on top of yours does not count. The fix is
          not pushed automatically then, and neither is a fix that builds on a fix of #12 that is not pushed yet.{' '}
          <Ui>Push</Ui> still pushes it. Nothing runs again by itself.
        </li>
      </ul>
    </>
  );
}
