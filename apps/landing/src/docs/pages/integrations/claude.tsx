import type { DocMeta } from '../../types';
import { DocLink, H2, H3, Illustration, Note, Pill, SettingsRow, Steps, Tip, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Claude (Anthropic)',
  summary: 'Run Claude on your Claude plan through Claude Code, or on an Anthropic API key, and what Ensemble runs on Claude.',
};

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        Claude, made by Anthropic, is one of the two AI providers Ensemble can use. Ensemble runs Claude on your computer,
        on the Claude plan you already have (through your Claude Code login) or on an Anthropic API key. There is no
        Ensemble account in between, and Ensemble stores no Claude credentials. When both Claude and Codex are signed in,
        Ensemble uses Claude by default and runs reviews on both.
      </p>

      <H2 id="what-you-need">What you need</H2>
      <p>One of these:</p>
      <ul>
        <li>
          <b>Your Claude plan</b> (Pro, Max or Ultra), signed in to Claude Code on this computer. Runs count against your
          plan&rsquo;s usage.
        </li>
        <li>
          <b>An Anthropic API key</b> from the Claude Console. Anthropic bills each run at API prices. Max, Ultra and Team
          plans include a monthly API allowance that a key from your linked Console organisation can use.
        </li>
      </ul>
      <p>
        You do not need to install anything for Ensemble itself: Ensemble downloads the Claude programs it needs (about 110 MB)
        the first time it starts. <Ui>Remove</Ui> in Settings → AI deletes them if you use only Codex.
      </p>

      <H2 id="set-it-up">Set it up</H2>
      <H3 id="claude-code-login">On your Claude plan</H3>
      <Steps>
        <li>
          Run <code>claude</code> in a terminal and sign in with your Claude account. You only do this once.
        </li>
        <li>
          Start Ensemble: <code>npx ensemble-review</code>.
        </li>
        <li>
          The Claude line in <Ui>Settings → AI</Ui> reads <Ui>Signed in to Claude Code.</Ui>
        </li>
      </Steps>
      <Illustration label="The Claude line in Settings, AI, reading Signed in to Claude Code." caption="The Claude status line on the AI tab.">
        <SettingsRow label="Claude" hint="Signed in to Claude Code." control={<Pill tone="green">Ready</Pill>} />
      </Illustration>
      <Tip>
        If <code>ANTHROPIC_API_KEY</code> is set in your shell, Ensemble uses the key first, and Anthropic bills it. To
        use your plan instead, untick <Ui>Use my API keys first</Ui> in Settings → AI. See{' '}
        <DocLink to="settings/ai#api-keys">Use my API keys first</DocLink>.
      </Tip>

      <H3 id="api-key">On an API key</H3>
      <Steps>
        <li>Create an API key in the Claude Console.</li>
        <li>
          Start Ensemble with the key in the environment: <code>ANTHROPIC_API_KEY=… npx ensemble-review</code>. To make it
          permanent, export <code>ANTHROPIC_API_KEY</code> in your shell profile.
        </li>
        <li>
          The Claude line in <Ui>Settings → AI</Ui> reads <Ui>Using ANTHROPIC_API_KEY.</Ui>
        </li>
      </Steps>
      <p>
        The key is the default when both are set, and it is the route Anthropic recommends for tools built on its Agent
        SDK. What Anthropic says about each route is on the{' '}
        <DocLink to="settings/how-providers-treat-your-work#your-claude-login">providers page</DocLink>.
      </p>

      <H2 id="what-runs-on-claude">What Ensemble runs on Claude</H2>
      <p>Every AI feature can run on Claude:</p>
      <ul>
        <li>
          <DocLink to="ai-review/overview">AI review</DocLink>: reviews, follow-ups, auto review, Check threads, the CI
          review, design diagrams and the review chat.
        </li>
        <li>
          <DocLink to="story-checks/overview">Story checks</DocLink> against the ticket and your docs.
        </li>
        <li>
          <DocLink to="ai-fix/overview">AI Fix</DocLink> and <DocLink to="implement-story/overview">Implement story</DocLink>
          , in the sandbox.
        </li>
        <li>
          The <DocLink to="docs-library/overview">Docs library</DocLink>, This Sprint&rsquo;s briefs and critical
          paths, and the summaries in Reports, Bots Monitoring and Slack.
        </li>
      </ul>
      <p>
        Ensemble picks a Claude model for each job (from Haiku for short summaries to Opus for deep reviews). Where
        a screen has a model menu, you can choose. Each run is labelled with the model and effort that ran it. Set the
        effort on the <DocLink to="settings/ai#effort">AI</DocLink> tab.
      </p>

      <H2 id="what-ensemble-sends">What Ensemble sends to Anthropic</H2>
      <p>
        For each run, the prompt and the material the run needs: code, diffs, pull request and ticket text, and docs
        sections. Every request goes from your computer straight to Anthropic. How Anthropic treats it depends on
        your account; see <DocLink to="settings/how-providers-treat-your-work#anthropic">How Anthropic and OpenAI treat
        your work</DocLink>.
      </p>
      <Note title="Your credentials stay yours">
        Claude Code keeps your login, and Ensemble reads a key only from the environment it starts in. Ensemble never
        stores, logs or forwards either, and there is no Ensemble server in between.
      </Note>

      <H2 id="limits-and-spend">Limits and spend</H2>
      <p>
        On an API key, there is no cap until you set a weekly amount in US dollars. On a Claude Code login,
        Ensemble&rsquo;s automatic runs stop at 10% of your week a day and 50% a week unless you change
        it. See{' '}
        <DocLink to="settings/ai-usage-and-spend">AI subscription usage and spend</DocLink>.
      </p>

      <H2 id="turn-it-off">Turn it off</H2>
      <ul>
        <li>
          To use Codex instead, choose <Ui>Codex</Ui> under <Ui>Automatic runs and default</Ui> on the AI tab, or start
          Ensemble with <code>ENSEMBLE_AI_PROVIDER=codex</code>.
        </li>
        <li>
          To turn every AI feature off, start Ensemble with <code>ENSEMBLE_AI_DISABLED=true</code>. The rest of Ensemble works as
          before.
        </li>
      </ul>
      <Note>
        If a download fails, the AI tab shows the reason and <Ui>Retry</Ui>. You can also run{' '}
        <code>ensemble ai install claude</code>, and <code>ensemble ai status</code> to check.
      </Note>
    </>
  );
}
