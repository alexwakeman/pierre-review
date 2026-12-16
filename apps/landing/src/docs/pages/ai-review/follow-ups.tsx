import type { DocMeta } from '../../types';
import { Chip, DocLink, FindingRow, H2, Illustration, MiniTable, Note, Thread, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Follow-up reviews',
  summary: 'After new commits, a follow-up review checks which findings were fixed and looks at what changed.',
};

function EarlierFindings(): JSX.Element {
  return (
    <Illustration
      label="The list of a re-review of pull request 612. Under To fix, the warning about a second email is marked Still open, with the one thing still needed. Under Done, the blocker on paid_at is addressed, with a line saying how."
      caption="Each earlier finding is a row in its group, with one line on how it was dealt with, or what is still needed."
      title="AI Review"
      meta="#612 · 2 newer commits"
    >
      <p style={{ margin: '0 0 4px' }} className="muted">
        To fix
      </p>
      <FindingRow chip="Still open" tone="amber">
        A retried refund sends a second email. <br />
        <b>The retry path still calls send_receipt() a second time.</b>
      </FindingRow>
      <p style={{ margin: '8px 0 4px' }} className="muted">
        Done
      </p>
      <FindingRow chip="Addressed" tone="green">
        RefundPolicy.allows() never reads paid_at. <br />
        <b>allows() now rejects orders paid more than 30 days ago.</b>
      </FindingRow>
    </Illustration>
  );
}

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        When a pull request was reviewed before, the next review does two jobs. It reviews what changed, and it
        checks each earlier finding against the code as it is now. You see, finding by finding, what was fixed, what
        is still open and why. Nothing is raised twice as if it were new.
      </p>
      <p>
        The earlier findings are rows in the tab's one list. Still-open ones sit in their group (<Ui>Blocker</Ui>,{' '}
        <Ui>To fix</Ui>, <Ui>Question</Ui> or <Ui>Minor</Ui>) with the new findings, because they count towards the verdict, marked{' '}
        <Ui>Still open</Ui> or <Ui>Partly done</Ui>. The rest are under <Ui>Done</Ui>. A row names who raised it when that was
        a teammate; open it to read what this review found.
      </p>

      <H2 id="what-is-followed-up">What is followed up</H2>
      <p>The follow-up reads the latest finished review of the pull request and takes its findings that:</p>
      <ul>
        <li>were posted to GitHub, whatever happened to them since; or</li>
        <li>are not posted yet and you have not ignored.</li>
      </ul>
      <p>
        A finding you ignored, one already settled by an accepted reply, and a repeat of a comment already on GitHub
        are left out. A line under the list says so, for example "Left out: 1 ignored, 4
        repeated posted comments."
      </p>
      <p>
        When the author of the pull request reviewed it with their own Ensemble and posted that review, your follow-up
        checks the author's points too, and does not post them again. A teammate's review is followed up while their{' '}
        <Ui>Request changes</Ui> still stands on GitHub. See <DocLink to="ai-review/team-reviews">Reviewing as a team</DocLink>.
      </p>

      <H2 id="the-outcomes">The outcomes</H2>
      <EarlierFindings />
      <MiniTable
        cols={[
          { key: 'chip', label: 'Outcome' },
          { key: 'means', label: 'What it means' },
        ]}
        rows={[
          { _key: 'a', chip: <Chip tone="green">Addressed</Chip>, means: 'The code now deals with it.' },
          { _key: 'p', chip: <Chip tone="amber">Partly addressed</Chip>, means: 'Some of it is done. It is raised again, linked to the original.' },
          { _key: 'n', chip: <Chip tone="red">Not addressed</Chip>, means: 'Nothing changed for it. It is raised again, linked to the original.' },
          { _key: 'l', chip: <Chip>No longer applies</Chip>, means: 'The code it was about is gone or changed so much that the point no longer fits.' },
          { _key: 'r', chip: <Chip tone="green">Reply accepted</Chip>, means: 'Someone replied on the thread and the reply settles it.' },
          { _key: 'f', chip: <Chip>Fix later</Chip>, means: 'The reply says it will be fixed in later work, and that is reasonable. A blocker is deferred only when its fix belongs in another repository.' },
          { _key: 'b', chip: <Chip tone="red">Pushed back</Chip>, means: 'Someone replied, but the point still stands.' },
          { _key: 'c', chip: <Chip>Not checked</Chip>, means: 'This review did not get to it. It is carried to the next review.' },
        ]}
      />
      <p>
        Ensemble never invents "addressed". On the same commit, an outcome cannot change: only new commits change a
        judgement. A partly addressed, not addressed or pushed-back finding is raised again in the new review, marked{' '}
        <Ui>Raised in the previous review</Ui>, so you can post it again or fix it.
      </p>

      <H2 id="the-one-line-how">The one-line how</H2>
      <p>
        Every outcome carries one short line in bold on the open finding. For an addressed finding it says how it was
        dealt with. For a finding that is not, or only partly, addressed, it names the one thing still needed. For an
        accepted reply, it says why the reply settles it. The same line appears on the thread's card elsewhere in
        Ensemble, and in the reply Ensemble posts when it resolves a thread for you.
      </p>

      <H2 id="pr-level-findings">Findings on the whole pull request</H2>
      <p>
        Some findings cannot be placed on a line, so they are posted as a comment on the pull request rather than as
        a thread. GitHub does not thread such comments, so the follow-up reads the pull request's conversation after
        the comment. An answer that links or quotes the finding counts as a reply to it. The same outcomes apply.
      </p>

      <H2 id="the-other-models-findings">The other model's findings</H2>
      <p>
        When a review runs on one model only, it also checks the other model's findings that are still open, for
        example when Codex has reached its usage limit and Claude reviews alone. Such a finding says{' '}
        <Ui>Raised by Codex · checked by Claude</Ui>. The checking model may find it fixed, but it never argues with
        it. See <DocLink to="ai-review/claude-and-codex#when-one-fails">Claude and Codex together</DocLink>.
      </p>

      <H2 id="closing-fixed-threads">Closing fixed threads</H2>
      <Thread
        file="refunds/policy.py:12"
        state="Resolved"
        tone="green"
        comments={[
          { who: 'Ensemble · dana', bot: true, text: 'Warning: RefundPolicy.allows() never reads paid_at.' },
          {
            who: 'Ensemble · dana',
            bot: true,
            text: 'Addressed in 4f1c2ab: allows() now rejects orders paid more than 30 days ago. Resolved by Ensemble’s Claude review.',
          },
        ]}
      />
      <p>
        <Ui>Resolve Ensemble threads when addressed</Ui> (on by default) replies "Addressed in" and the commit, with the
        one-line how, then resolves the thread. It acts after any review you run, on any open pull request, on every
        thread an Ensemble started: yours or a teammate&rsquo;s. Ensemble never resolves a thread a person started. In
        the <Ui>Review</Ui> tab, a finding that is done but whose thread is still open on GitHub is under{' '}
        <Ui>Done, not resolved</Ui>. See{' '}
        <DocLink to="settings/ai-review">Settings → AI review</DocLink>.
      </p>

      <H2 id="still-open">When a point is still open</H2>
      <p>
        If a posted review finds an earlier point still open, it says where, on GitHub, so the author can act: one{' '}
        <Ui>Still open:</Ui> reply on the thread per commit. A thread that was resolved without a fix is reopened
        once, ever. If it is resolved again, a warning or blocker gets one new thread that links the old one; a nit,
        a question or a person's comment is left alone.
      </p>
      <p>
        <Chip>Fix later</Chip> works on any thread, a teammate's Ensemble point or a person's comment too: when a person
        replies that it will be fixed in later work, such as a named ticket, and the review accepts that, the point is
        no longer open. It does not stop an approval and gets no <Ui>Still open:</Ui> reply.
      </p>
      <p>
        A fix that can only be made in another repository can always wait for that repository, even for a blocker. The
        review names the repository, for example <Ui>Reply accepted: to be fixed in acme/api</Ui>. A blocker's fix
        that can be made here is not put off. When the review does not accept a deferral, its reply names one change
        this pull request can make.
      </p>
      <Note>
        On your own pull request, Ensemble only replies. It never reopens a thread or starts a new one there. On a thread
        you resolved yourself, Ensemble writes nothing: it shows <Ui>Not addressed · Resolved</Ui> and what is still
        needed, and offers <Ui>Post still open</Ui> if you want to say so on GitHub.
      </Note>
    </>
  );
}
