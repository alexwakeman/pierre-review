import type { DocMeta } from '../../types';
import { DocLink, FindingRow, H2, H3, Illustration, MiniTable, Note, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Acceptance criteria',
  summary:
    'How the story check works out a ticket\'s acceptance criteria, where it finds the ticket\'s own criteria on each tracker, and what every status means.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        Acceptance criteria are the testable parts of a ticket: &ldquo;a partial refund keeps the order
        open&rdquo;, &ldquo;no refunds after 30 days&rdquo;. The story check judges the code against each one. This
        page says how the check works them out, where it finds the ticket&rsquo;s own criteria, and what each
        status on a criterion means.
      </p>

      <H2 id="how-the-check-works-them-out">How the check works them out</H2>
      <p>
        On every check, AI reads the whole ticket: the title, the description and the criteria section, if there is
        one. It lists every testable requirement once, as one short sentence. The criteria section comes first, then
        anything else the ticket asks for. When the description and the criteria section say the same thing, it is
        one criterion.
      </p>
      <p>
        A check keeps the words of the last check for a requirement that did not change, so a criterion you confirmed
        by hand stays confirmed.
      </p>


      <H2 id="where-ensemble-finds-them">Where the ticket&rsquo;s own criteria are</H2>
      <MiniTable
        cols={[
          { key: 't', label: 'Tracker' },
          { key: 'w', label: 'The criteria section' },
        ]}
        rows={[
          {
            _key: 'jira',
            t: 'Jira',
            w: 'The acceptance criteria field you choose for each issue type. "Ensemble picks" uses the field whose name best matches "Acceptance Criteria".',
          },
          {
            _key: 'gh',
            t: 'GitHub Issues',
            w: 'The issue\'s sub-issues, else a task list in the body, else an "Acceptance criteria" heading in the body.',
          },
          {
            _key: 'linear',
            t: 'Linear',
            w: 'The issue\'s sub-issues, else a task list in the description, else an "Acceptance criteria" heading.',
          },
          {
            _key: 'notion',
            t: 'Notion',
            w: 'The property you map as Acceptance criteria, else a task list or an "Acceptance criteria" heading in the page.',
          },
        ]}
      />
      <p>
        The ticket&rsquo;s text, in the story view&rsquo;s <Ui>Ticket</Ui> tab, says where its criteria section is, for example &ldquo;Criteria section:
        Acceptance Criteria · Change in Settings&rdquo;. On Jira, choose the field in{' '}
        <DocLink to="integrations/jira#choose-the-ticket-fields">Settings → Integrations → Ticket fields</DocLink>. A
        change applies at once to every stored ticket of that type.
      </p>
      <p>
        Criteria can be written any way: bullets, a numbered list, Given/When/Then scenarios, a table or prose.
      </p>

      <H3 id="a-ticket-with-no-criteria">A ticket with no criteria section</H3>
      <p>
        The check still lists criteria, from the title and description. A title alone gives at least one. Only an
        empty ticket has none. It is better to write the criteria in the ticket: the check is only as good as the
        ticket.
      </p>

      <H2 id="what-each-status-means">What each status means</H2>
      <Illustration
        label="The six criterion statuses as chips, each with a one-line example"
        caption="Criterion statuses, as the story check shows them. In the story view each also has its own mark: a tick, a half circle, a cross, a question mark or a ring."
      >
        <FindingRow chip="Met" tone="green">
          The code does it, in a pull request the check names.
        </FindingRow>
        <FindingRow chip="Met outside code changes" tone="green">
          No code needed; a person&rsquo;s comment on the ticket says it was done.
        </FindingRow>
        <FindingRow chip="Partly met" tone="amber">
          Some of it is there; the check says what is missing.
        </FindingRow>
        <FindingRow chip="Not met" tone="red">
          It is not in any of the ticket&rsquo;s pull requests.
        </FindingRow>
        <FindingRow chip="Can&rsquo;t tell from the code" tone="grey">
          The code alone cannot show it, or a pull request could not be read.
        </FindingRow>
        <FindingRow chip="Not checked" tone="grey">
          No check has judged it yet.
        </FindingRow>
      </Illustration>
      <ul>
        <li>
          <Ui>Met</Ui>: a pull request delivers it. The check names the pull request (&ldquo;Done in #612&rdquo;)
          and the evidence. When only code outside the ticket does it, the criterion says so: &ldquo;Already in
          acme/api (no PR on this ticket)&rdquo;. See{' '}
          <DocLink to="story-checks/overview#code-outside-the-ticket">Code outside the ticket</DocLink>.
        </li>
        <li>
          <Ui>Met outside code changes</Ui>: no pull request delivers it and none needs to, because a person&rsquo;s
          comment on the ticket says plainly it was done another way: a setting, content, a manual step or a
          decision. The criterion shows &ldquo;Per Dana Wu&rsquo;s comment, 4 Mar&rdquo;, which opens that comment.
          See <DocLink to="story-checks/ticket-comments">Ticket comments</DocLink>.
        </li>
        <li>
          <Ui>Partly met</Ui>: part of it is in the code; the check says which part is not.
        </li>
        <li>
          <Ui>Not met</Ui>: it is not in the code. The check says which pull request it belongs in (&ldquo;Code
          in&rdquo; or &ldquo;Where this belongs&rdquo;), so you can post it there as a gap.
        </li>
        <li>
          <Ui>Can&rsquo;t tell from the code</Ui>: the code cannot answer it (a wording decision, a visual detail), or
          one of the pull requests could not be read. Ensemble never turns &ldquo;could not look&rdquo; into &ldquo;not
          met&rdquo;. In the story view the row reads <Ui>Can&rsquo;t tell</Ui> and offers <Ui>Ask how to test</Ui>,
          which puts that question to the story&rsquo;s chat, and <Ui>Confirm by hand</Ui> (below).
        </li>
        <li>
          <Ui>Not checked</Ui>: no check has run since the criterion appeared.
        </li>
      </ul>

      <H2 id="confirm-by-hand">Confirm a criterion by hand</H2>
      <p>
        Some criteria only a person can check: a speed target, how a screen looks. When the check says{' '}
        <Ui>Can&rsquo;t tell</Ui>, test it yourself, then press <Ui>Confirm by hand</Ui> on its row in the story view.
      </p>
      <Illustration
        label="Criterion AC6, The refund form answers in under a second, confirmed by hand: a person mark, the word Confirmed by hand, and the line Confirmed by hand by dana, 1 hour ago. The check can't tell from the code. The state line reads 3 of 6 criteria met, 1 confirmed by hand."
        caption="A criterion confirmed by hand. It has its own mark and its own count."
      >
        <p>
          <b>3 of 6 criteria met</b> <span className="muted">· 1 confirmed by hand</span>
        </p>
        <FindingRow chip="Confirmed by hand" tone="blue">
          AC6 The refund form answers in under a second
        </FindingRow>
        <p className="muted" style={{ margin: '4px 0 0' }}>
          Confirmed by hand by dana, 1 hour ago. The check can&rsquo;t tell from the code. ⓘ <b>Withdraw</b>
        </p>
      </Illustration>
      <ul>
        <li>
          The row gets a person mark (never a tick) and the word <Ui>Confirmed by hand</Ui>, with a line that says
          who and when: <Ui>Confirmed by hand by dana, 1 hour ago. The check can&rsquo;t tell from the code.</Ui>{' '}
          <Ui>Ask how to test</Ui> stays.
        </li>
        <li>
          The state line says it apart, after the check&rsquo;s own count: <Ui>3 of 6 criteria met · 1 confirmed by
          hand</Ui>.
        </li>
        <li>
          The state line&rsquo;s one mark counts it: when every other criterion is met, the mark is the tick for all
          pass. The count of met criteria beside it does not change.
        </li>
        <li>
          <Ui>Withdraw</Ui>, on the same line, takes it back.
        </li>
      </ul>
      <p>What it does not change:</p>
      <ul>
        <li>
          It is your statement, not a check result. No count of met criteria includes it: not the story check&rsquo;s,
          not the <Ui>Criteria</Ui> chip on a pull request, not the Review tab, This Sprint or Pending. It never
          stops the automatic story check.
        </li>
        <li>
          It is saved on this computer only. Nothing is written to the tracker or to GitHub, and your teammates do
          not see it.
        </li>
      </ul>
      <p>When a later check runs:</p>
      <ul>
        <li>
          If the check proves the criterion met, the proof wins and the hand mark goes.
        </li>
        <li>
          If the check says <Ui>Not met</Ui> or <Ui>Partly met</Ui>, the check&rsquo;s mark and word stay. The row
          adds your confirmation with <Ui>The latest check disagrees.</Ui>, and the state line adds, for example,{' '}
          <Ui>the check disagrees with 1 hand confirmation</Ui>.
        </li>
        <li>
          A confirmation belongs to the criterion&rsquo;s words. If a later check words the criterion differently,
          your confirmation no longer shows, and you confirm it again. If the same words come back, it shows again.
        </li>
      </ul>
      <p>
        <Ui>Confirm by hand</Ui> is offered only on <Ui>Can&rsquo;t tell</Ui>. On <Ui>Not met</Ui> or{' '}
        <Ui>Partly met</Ui> the check found something against the criterion, so fix it or re-check instead.
      </p>

      <H2 id="how-the-counts-work">How the counts work</H2>
      <p>
        &ldquo;Met&rdquo; and &ldquo;Met outside code changes&rdquo; both count as done, but they are counted apart,
        for example &ldquo;4 met + 1 outside code of 6&rdquo;. A criterion met only by code outside the ticket
        counts as met and is named apart: &ldquo;4 of 6 met, 1 already outside the ticket&rdquo;. Partly met, Not
        met and Can&rsquo;t tell all count as not done. The number on a This Sprint card comes from the same latest check.
        A criterion confirmed by hand is counted apart, only in the story view.
      </p>
      <Note>
        A verdict is AI&rsquo;s reading of the code against the ticket. Each one names its evidence so you can check
        it. A &ldquo;Met outside code changes&rdquo; verdict stands only when the comment it cites is a real
        comment by a person on that ticket; Ensemble checks that before it shows it.
      </Note>
    </>
  );
}
