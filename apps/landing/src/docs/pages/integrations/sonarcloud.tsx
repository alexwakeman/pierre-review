import type { DocMeta } from '../../types';
import { Btn, DocLink, ExtLink, Field, FindingRow, H2, H3, Illustration, Note, Pill, Section, Steps, TextBox, Ui, Warning } from '../../kit';

export const meta: DocMeta = {
  title: 'SonarCloud',
  summary: 'Show SonarCloud\'s analysis of each pull request, and let AI Fix work on its issues.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        If your team uses <ExtLink href="https://sonarcloud.io">SonarCloud</ExtLink>, Ensemble can read its analysis of each
        pull request: the quality gate, issues, security hotspots and SonarCloud’s advice on how to fix them. AI Review
        uses them as evidence, the Review tab lists them, AI Fix can fix them, and Ensemble can post them to the pull
        request as one GitHub review. Ensemble only reads from SonarCloud; it never changes anything there.
      </p>


      <H2 id="what-you-need">What you need</H2>
      <ul>
        <li>A SonarCloud organisation that analyses your pull requests.</li>
        <li>
          A SonarCloud token. Create one in SonarCloud under <Ui>My Account → Security</Ui>.
        </li>
        <li>The organisation key.</li>
      </ul>

      <H2 id="set-it-up">Set it up</H2>
      <Illustration
        label="The SonarCloud section of Settings → Integrations: organisation key acme, token saved, project keys for each repository, and a Test connection button"
        caption="Settings → Integrations → SonarCloud, for one workspace."
      >
        <Section title="SonarCloud" desc="Feed SonarCloud’s findings into AI Review and AI Fix.">
          <Field label="Organization key">
            <TextBox value="acme" mono />
          </Field>
          <Field label="Token">
            <TextBox value="Saved" />
          </Field>
          <Field label="Project keys">
            <TextBox value="acme/payments → acme_payments · Found" />
          </Field>
          <Btn>Test connection</Btn>
        </Section>
      </Illustration>
      <Steps>
        <li>
          Open <DocLink to="settings/integrations">Settings → Integrations</DocLink> and find <Ui>SonarCloud</Ui>.
        </li>
        <li>
          Enter the <Ui>Organization key</Ui> and paste the <Ui>Token</Ui>.
        </li>
        <li>
          Check the <Ui>Project keys</Ui>. Each repository uses SonarCloud’s own default, <code>owner_repo</code>. Type
          a key only if yours is different.
        </li>
        <li>
          Press <Ui>Test connection</Ui>. Every field saves as you go; the token saves when you press Enter or leave the box. Each repository is marked <Ui>Found</Ui> or{' '}
          <Ui>Not found</Ui>.
        </li>
      </Steps>
      <Note title="The token is write-only">
        The token is stored sealed on your computer and is never shown again, or included in an export. To change it,
        press <Ui>Replace</Ui> and type a new one. It is sent only to sonarcloud.io.
      </Note>

      <H2 id="what-ensemble-reads">What Ensemble reads</H2>
      <p>
        For each pull request, Ensemble reads SonarCloud’s analysis when a review runs, when you press <Ui>Refresh</Ui>,
        and when AI Fix opens. Opening a tab never calls SonarCloud; it shows what was read before.
      </p>
      <ul>
        <li>The quality gate and each failing condition in words, with the files behind it, for example coverage on new code.</li>
        <li>Open issues and security hotspots, the most severe first, up to 50, with the total (“50 of 132”).</li>
        <li>For each one: the rule, the flagged lines, why it matters and how to fix it.</li>
      </ul>
      <Warning title="Only an analysis of this exact commit is used">
        SonarCloud often finishes its analysis a few minutes after a push. Until it has analysed the commit you are
        looking at, Ensemble shows nothing for it, rather than the previous commit’s issues. Press <Ui>Refresh</Ui> a
        little later.
      </Warning>

      <H2 id="where-you-see-it">Where you see it</H2>
      <Illustration
        label="SonarCloud in the Review tab's list: a failed quality gate condition, one Major code smell and one security hotspot as rows, then the SonarCloud buttons and one line: Quality gate failed, Coverage 40%"
        caption="SonarCloud in the Review tab’s list."
      >
        <FindingRow chip="Quality gate failed" tone="red">
          Coverage on new code is 40%. The quality gate needs at least 80%.
        </FindingRow>
        <FindingRow chip="Major" tone="amber">
          refunds/policy.py:41 · Refactor this function to reduce its complexity.
        </FindingRow>
        <FindingRow chip="Security hotspot" tone="blue">
          refunds/export.py:12 · Make sure this regular expression cannot run for a very long time.
        </FindingRow>
        <Pill>Refresh SonarCloud</Pill> <Pill>Post SonarCloud findings</Pill> <Pill>Open in SonarCloud</Pill>
        <p>SonarCloud · Quality gate failed · Coverage 40% · New lines 120</p>
      </Illustration>
      <ul>
        <li>
          <strong>AI Review:</strong> the reviewer is given the gate and the most severe items as evidence. It raises a
          finding only where it agrees, and does not copy the list.
        </li>
        <li>
          <strong>The Review tab:</strong> each failed gate condition and issue for the pull request’s latest commit is
          a row in the tab’s list (failed conditions and blocker, critical and major issues under <Ui>To fix</Ui>, minor
          and info ones under <Ui>Minor</Ui>); open one for its place (a link into Changes), its lines and <Ui>How to fix</Ui>. Under the
          list, beside <Ui>Check threads</Ui> and <Ui>Copy all</Ui>, are <Ui>Refresh SonarCloud</Ui>, <Ui>Post SonarCloud
          findings</Ui> and <Ui>Open in SonarCloud</Ui>, and one line gives the quality gate and the new-code figures.
          When the review is of an older commit, that line names the latest commit. With no result it says only{' '}
          <Ui>Not run</Ui>, <Ui>Not configured</Ui>, <Ui>No access</Ui> or <Ui>Could not read</Ui>; open it for the reason.
        </li>
        <li>
          <strong>AI Fix:</strong> the failing gate conditions and the issues appear under <Ui>SonarCloud issues</Ui> in
          the list of things to fix. See <DocLink to="ai-fix/what-to-fix">Choose what to fix</DocLink>.
        </li>
      </ul>

      <H3 id="post-to-github">Post to GitHub</H3>
      <p>
        <Ui>Post SonarCloud findings</Ui> posts one GitHub review for the commit, under your account. An issue on a
        changed line gets its own comment on that line; everything else goes in the review’s summary. An issue already
        posted for an earlier commit is not posted again. The line under the button then says, for example, “Posted to
        GitHub: 12 on the changed lines, 5 in the summary, 3 already there from an earlier commit.”
      </p>
      <p>
        With auto-posting on, Ensemble posts SonarCloud’s findings after each auto review, unless you turn that off. When
        SonarCloud finishes after the review, Ensemble posts them when the analysis lands, for up to 2 hours. See{' '}
        <DocLink to="ai-review/verdicts-and-posting">Verdicts and posting</DocLink>.
      </p>

      <H2 id="turn-it-off">Turn it off</H2>
      <p>
        In <Ui>Settings → Integrations → SonarCloud</Ui>, press <Ui>Remove</Ui> beside the token. Ensemble stops reading
        SonarCloud for that workspace. Each workspace has its own setting.
      </p>
    </>
  );
}
