import type { DocMeta } from '../../types';
import { Diff, DocLink, FindingRow, H2, Illustration, Note, Steps, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'AI Fix tab',
  summary: 'Ask an agent to fix findings, failing checks or merge conflicts, then push the result.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        The <Ui>Fix</Ui> tab asks an AI agent to change the pull request's code for you. You choose what to
        fix: findings from the AI review, review threads, failing checks, unmet ticket criteria, or the branch's
        merge conflicts. The agent works on a copy of the branch inside a sandbox on your computer, runs the
        repository's own checks there, and shows you the diff. Nothing is pushed until you press Push. This page
        describes the tab; the <DocLink to="ai-fix/overview">AI Fix</DocLink> section explains it in full.
      </p>


      <H2 id="what-you-see">What you see</H2>
      <p>
        A bar of six steps heads the tab in every state: <Ui>Choose</Ui>, <Ui>Setup</Ui> (the sandbox is made),{' '}
        <Ui>Plan</Ui>, <Ui>Fix</Ui>, <Ui>Check</Ui> and <Ui>Push</Ui>, each done, under way or waiting, with one short
        fact. The model, the cost,
        the repositories, services and network sit behind one control beside it, with <Ui>Resume</Ui>,{' '}
        <Ui>Discard</Ui> and <Ui>New fix</Ui> when they apply.
      </p>

      <H2 id="what-you-can-do">What you can do</H2>
      <Steps>
        <li>
          Open the tab. <Ui>Choose what to fix</Ui> lists what can be fixed, one row per item with a tick box, in
          sections. Items the review links as the same issue share one row and one tick box. Use the presets <Ui>All</Ui>, <Ui>Blocker and To fix</Ui> or <Ui>None</Ui>, and pick a row to read
          it on the right.
        </li>
        <li>
          In the bar under the list, choose a model, and tick <Ui>Plan first</Ui> if you want to agree a plan first. See{' '}
          <DocLink to="ai-fix/plan-first">Plan first</DocLink>.
        </li>
        <li>
          Choose <Ui>Start fix</Ui>. The tab shows what the agent did last, and each item under <Ui>Working on</Ui>,{' '}
          <Ui>Fixed</Ui>, <Ui>Left on purpose</Ui> or <Ui>Waiting</Ui> as the agent says how it goes.{' '}
          <Ui>Show terminal</Ui> shows every step. Send it a message to ask for more.
        </li>
        <li>
          Read the result: how many items were fixed, each item under <Ui>Fixed</Ui>, <Ui>Left on purpose</Ui> (with
          the agent's reason) or <Ui>Nothing reported</Ui>, the diff beside them, the test results, and{' '}
          <Ui>The work</Ui>.
        </li>
        <li>
          In the push bar at the foot, check the commit message and where it goes, then choose <Ui>Push</Ui>. Or
          discard the fix.
        </li>
      </Steps>

      <Illustration
        label="An AI Fix result: 2 of 2 fixed, both under Fixed, and the diff of policy.py."
        caption="A finished fix, before Push."
      >
        <p>
          <b>2 of 2 fixed</b>
        </p>
        <FindingRow chip="Fixed" tone="green">
          F1 RefundPolicy.allows() never reads paid_at
        </FindingRow>
        <FindingRow chip="Fixed" tone="green">
          F2 Retried refund sends a second email
        </FindingRow>
        <Diff
          file="payments/refunds/policy.py"
          lines={[
            { k: '-', t: '    return refund.amount > 0' },
            { k: '+', t: '    return refund.amount > 0 and not refund.too_late()' },
          ]}
        />
      </Illustration>

      <H2 id="merge-conflicts">Resolve merge conflicts with AI</H2>
      <p>
        When the branch conflicts with its base, the list includes <Ui>Resolve merge conflicts</Ui>. The agent
        merges the base first, then makes the other fixes on top. Ensemble checks the merge before it lets you push
        it. See <DocLink to="ai-fix/resolve-merge-conflicts">Resolve merge conflicts with AI Fix</DocLink>.
      </p>

      <Note title="What you need">
        AI Fix needs the AI features and a container runtime (Docker or microsandbox) for the sandbox. Without a
        runtime, the tab still lists what would be fixed and shows one line with <Ui>How to set up</Ui>. See{' '}
        <DocLink to="integrations/sandbox-runtimes">Sandbox runtimes</DocLink>.
      </Note>
      <Warning>
        Push writes commits to the pull request's branch on GitHub, under your account. AI Fix pushes only to this
        pull request's repository. Edits the agent made in any other repository are left out.
      </Warning>
    </>
  );
}
