import type { DocMeta } from '../../types';
import { Btn, Chip, DocLink, FindingRow, Group, H2, Illustration, MiniTable, Note, Tip, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Choose what to fix',
  summary: 'Tick the findings, threads, failing checks and ticket gaps the agent should work on.',
};

function PickerPicture(): JSX.Element {
  return (
    <Illustration
      label="Choose what to fix on pull request 612, 4 of 5 ticked, with the presets All, Blocker and To fix, and None. Under Claude's findings, the blocker and the warning are ticked; the blocker's row also holds Sam's thread on the same issue, marked +1 same, so its tick counts two items; under Ticket gaps, S1-AC3 is ticked; under Style bot comments, one comment is not ticked. The bar under the list: 4 ticked, all fit in one fix, Plan first, and Start fix."
      caption="Choose what to fix: one row per item, in sections; the review's same-issue items share a row. Style bot comments start unticked."
      title="Choose what to fix · 4 of 5 ticked"
      meta="#612 Partial refunds"
    >
      <p>
        <Btn>All</Btn> <Btn>Blocker and To fix</Btn> <Btn>None</Btn>
      </p>
      <Group first>☑ Claude’s findings · 3 of 3</Group>
      <FindingRow chip="☑ Blocker" tone="red">
        RefundPolicy.allows() never reads paid_at <span className="muted">+1 same</span>
      </FindingRow>
      <FindingRow chip="☑ To fix" tone="amber">A retried refund sends a second email</FindingRow>
      <Group>☑ Ticket gaps · 1 of 1</Group>
      <FindingRow chip="☑ To fix" tone="amber">S1-AC3 No refunds after 30 days</FindingRow>
      <Group>☐ Style bot comments · 0 of 1</Group>
      <FindingRow chip="☐ Your call" tone="blue">Line too long (104 &gt; 100)</FindingRow>
      <p>
        <span className="muted">4 ticked · all fit in one fix</span> <Chip>Model: Claude Opus 5.5</Chip>{' '}
        <Chip>☐ Plan first</Chip> <Btn tone="go">Start fix</Btn>
      </p>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        Before a fix starts, the <Ui>AI Fix</Ui> tab shows <Ui>Choose what to fix</Ui>: every item the agent could work
        on, one row each, in sections, each with a tick box. The agent is given exactly the items you tick, and nothing
        else. Each row carries the same group mark as on the <Ui>AI Review</Ui> tab (<Ui>Blocker</Ui>,{' '}
        <Ui>To fix</Ui>, <Ui>Your call</Ui>). Pick a row to read it on the right, drawn as on the AI Review tab, with{' '}
        <Ui>Open in AI Review</Ui>.
      </p>

      <H2 id="the-sections">The sections</H2>
      <PickerPicture />
      <MiniTable
        cols={[
          { key: 's', label: 'Section' },
          { key: 'w', label: 'What it holds' },
          { key: 'd', label: 'Ticked at first' },
        ]}
        rows={[
          { _key: 'm', s: 'Merge conflicts', w: 'Resolve merge conflicts with the base branch, when the pull request has conflicts and you can push to it.', d: 'Yes' },
          { _key: 'f', s: 'Claude’s findings (or Codex’s)', w: 'The review’s findings, except ones you ignored. Questions are left out: they are answered with a reply, not a code change.', d: 'Yes' },
          { _key: 'e', s: 'Earlier findings still open', w: 'Findings of earlier reviews that the follow-up found not, or only partly, addressed.', d: 'Yes' },
          { _key: 'j', s: 'Threads Claude says need a fix', w: 'Other people’s threads a judgement found valid and not addressed.', d: 'Yes' },
          { _key: 'u', s: 'Unanswered threads', w: 'Threads with no reply and no later change.', d: 'Yes' },
          { _key: 'c', s: 'CI failures', w: 'Failures the CI review says this pull request can fix.', d: 'Yes' },
          { _key: 'q', s: 'SonarCloud issues', w: 'Issues SonarCloud found on this commit.', d: 'Yes' },
          { _key: 'b', s: 'Style bot comments', w: 'Comments by linters and style bots.', d: 'No' },
          { _key: 't', s: 'Ticket gaps', w: 'Acceptance criteria the story check found not met or partly met, and missing pieces.', d: 'Yes' },
        ]}
      />
      <p>
        A thread appears in one section only. A section is shown only when it has items. A section's heading ticks or
        clears the whole section and counts its ticks. Above the list, <Ui>All</Ui> ticks every item,{' '}
        <Ui>Blocker and To fix</Ui> keeps only those two groups, and <Ui>None</Ui> clears every tick. The bar under the
        list says how many are ticked and whether they fit in one fix.
      </p>
      <p>
        For where each of these comes from, see <DocLink to="ai-review/run-a-review#read-the-findings">Run a review</DocLink>,{' '}
        <DocLink to="ai-review/check-threads">Check threads</DocLink>, <DocLink to="ai-review/ci-review">CI review</DocLink>,{' '}
        <DocLink to="integrations/sonarcloud">SonarCloud</DocLink> and{' '}
        <DocLink to="story-checks/acceptance-criteria">Acceptance criteria</DocLink>.
      </p>

      <H2 id="same-issue">Same issue</H2>
      <p>
        When the review links items as one defect (see{' '}
        <DocLink to="pull-request/ai-review-tab#same-issue">Same issue</DocLink> on the AI Review tab), they are one row
        in the section of the most urgent one, with <Ui>+1 same</Ui> beside its title. Its tick box ticks or clears
        every item in it, and shows a dash when only some are ticked. Pick the row to read it; the pane lists the
        others under <Ui>Same issue</Ui>, and pressing one shows it.
      </p>
      <ul>
        <li>
          The ticked count still counts items, not rows: a ticked row of two items adds 2. A section heading counts
          the items in its rows.
        </li>
        <li>
          <Ui>Blocker and To fix</Ui> ticks the whole row when any item in it is a blocker or to fix.
        </li>
        <li>
          The agent gets every item with its own number, and is told which ones the review says are one defect: fix
          it once, and still name every item in its report. So each item gets its own line in the result.
        </li>
        <li>
          The links come from the review the fix starts from. A later <DocLink to="ai-review/check-threads">Check
          threads</DocLink> run can link more on the AI Review tab than this list shows.
        </li>
      </ul>

      <H2 id="which-review">Which review it uses</H2>
      <p>
        The tab uses the last review that finished. It says so when a newer one is running, or when the latest one
        failed. When you press <Ui>Fix from this review</Ui> on an earlier review, it uses that one and says{' '}
        <Ui>Uses the review you picked, not the latest.</Ui>
      </p>

      <H2 id="wont-fit">When an item will not fit</H2>
      <p>
        There is a limit to how much text one fix can be given. Items are given in order of priority: CI failures and
        blockers first, nits last. When your ticks go over the limit, the items that would be cut show{' '}
        <Ui>Won’t fit</Ui>. Untick something else to make room, or fix them in a second run. Nothing is cut silently:
        the agent is told which items were left out.
      </p>

      <H2 id="fix-ci-failures-only">Fix CI failures only</H2>
      <p>
        <Ui>Fix with AI</Ui>, in the <Ui>CI check</Ui> section of the <Ui>AI Review</Ui> tab, opens <Ui>AI Fix</Ui> with
        only the CI failures ticked. You can tick more before you press <Ui>Start fix</Ui>. With no AI review at all, the
        tab says <Ui>No AI review yet. This fix works on the CI check’s failures.</Ui> A failure marked{' '}
        <Ui>Not from this change</Ui> is listed too, but when you open the tab yourself it is not ticked. Automatic
        fixes never pick it.
      </p>

      <H2 id="add-your-own-words">Add your own words</H2>
      <p>
        Once the fix is running or done, the message box takes your own instructions: "also add a test for a refund on
        day 30", "keep the old function name". Each message is one more build turn in the same sandbox. See{' '}
        <DocLink to="ai-fix/overview#watch-it-work">Fix a pull request with AI Fix</DocLink>.
      </p>
      <Tip>
        To shape the fix before any code changes, tick <Ui>Plan first</Ui>. See <DocLink to="ai-fix/plan-first">Plan first</DocLink>.
      </Tip>
      <Note>
        An automatic fix (after an auto review of your own pull request) uses the sections ticked under{' '}
        <Ui>Always include</Ui> in <Ui>Settings → AI review</Ui>: by default every section except style bot comments.
        It never fixes ticket gaps or merge conflicts. See <DocLink to="ai-fix/push-and-auto-fix">Push the fix, and auto fix</DocLink>.
      </Note>
    </>
  );
}
