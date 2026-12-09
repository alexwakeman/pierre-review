import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { Link } from '../router';
import { FREE_TEAM_SIZE, LICENSE_URL, REPO_URL, SITE_NAME } from '../lib/site';
import { VENDOR_COMPANY_NUMBER, VENDOR_NAME, VENDOR_REGISTERED_IN, VENDOR_REGISTERED_OFFICE } from '../lib/licence';
import { LEGAL_LINK, LegalPage, LegalSection, P, UL } from '../components/legal';

// About. The plain reading layout of the legal pages (components/legal.tsx), because
// this page is read for facts, not sold to.
//
// "Who makes Ensemble" comes FIRST: a team lead who is about to run a tool on every
// developer's machine asks who is behind it before anything else. ⚠ Every line there is a
// fact the site already states elsewhere (the company: lib/licence.ts; one person answering:
// pages/Contact.tsx; the builder's own team: components/board/InUse.tsx). ⚠ NO NAMES, by the
// builder's choice (2026-12-09): no person, client or photograph. Never add or guess one.
//
// "Using your own Claude login" lives HERE, not in the docs: it is a statement about
// the product and Anthropic's terms, and the docs' providers page points here
// (docs/pages/settings/how-providers-treat-your-work.tsx #your-claude-login). Keep the
// quotations word for word and dated; say nothing Anthropic has not said. The page is
// upfront that Ensemble runs on a Claude plan, but never words that route as approved by
// Anthropic (CLAUDE.md, the credential ladder).

const LINK = LEGAL_LINK;
const A_LEGAL = 'https://code.claude.com/docs/en/legal-and-compliance';
const A_LEGAL_SOURCE = 'Legal and compliance, Claude Code Docs (retrieved 30 November 2026)';
const A_HELP = 'https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account';
const A_SDK_PLAN = 'https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan';

function Quote({ children }: { children: string }): JSX.Element {
  return (
    <figure className="lg-quote">
      <blockquote cite={A_LEGAL}>{children}</blockquote>
      <figcaption>
        <a className={LINK} href={A_LEGAL} target="_blank" rel="noreferrer noopener">
          {A_LEGAL_SOURCE}
        </a>
      </figcaption>
    </figure>
  );
}

export default function About(): JSX.Element {
  useSeo(seoFor('/about'));

  return (
    <LegalPage
      pigment="verdigris"
      title={`About ${SITE_NAME}`}
      dateLine="Updated 9 December 2026"
      intro={
        <p>
          {SITE_NAME} is a dashboard and a set of AI tools for a team&rsquo;s pull requests. It runs only on your
          computer, with your own GitHub sign-in and your own AI account. There is no {SITE_NAME} server and no{' '}
          {SITE_NAME} account. It is free for individuals, and for organisations where no more than {FREE_TEAM_SIZE}{' '}
          people use it.
        </p>
      }
    >
      <LegalSection id="who-makes-it" heading={`Who makes ${SITE_NAME}`}>
        <P>
          {SITE_NAME} is made by {VENDOR_NAME}, a company registered in {VENDOR_REGISTERED_IN} (company number{' '}
          {VENDOR_COMPANY_NUMBER}). Registered office: {VENDOR_REGISTERED_OFFICE}.
        </P>
        <UL>
          <li>
            {SITE_NAME} has one builder, who also answers every message from the{' '}
            <Link className={LINK} to="/contact">
              contact form
            </Link>
            : usually the same day, and always within two working days.
          </li>
          <li>
            The builder&rsquo;s own team uses it: five independent consultants on a full-stack web application for a
            UK government project. The home page has{' '}
            <Link className={LINK} to="/#proof">
              what it measured there
            </Link>
            .
          </li>
          <li>
            The source is public on{' '}
            <a className={LINK} href={REPO_URL} target="_blank" rel="noreferrer noopener">
              GitHub
            </a>
            , under the{' '}
            <a className={LINK} href={LICENSE_URL} target="_blank" rel="noreferrer noopener">
              Ensemble License
            </a>
            , so you can read what it does before you run it. Each release is in the{' '}
            <Link className={LINK} to="/docs/changelog">
              changelog
            </Link>
            .
          </li>
          <li>
            A licence for a larger team is bought from the same company.{' '}
            <Link className={LINK} to="/pricing">
              See the prices
            </Link>
            .
          </li>
        </UL>
      </LegalSection>

      <LegalSection id="your-claude-login" heading="Running on your Claude plan">
        <P>
          {SITE_NAME} runs on the Claude plan you already have (Pro, Max or Ultra), through the Claude Code login on
          your computer, or on an Anthropic API key. Which one you use is your choice.
        </P>

        <h3 className="lg-h3">How it works</h3>
        <UL>
          <li>
            Sign in once with <code>claude</code>, through Anthropic&rsquo;s own flow. {SITE_NAME} has no Claude
            sign-in of its own.
          </li>
          <li>
            Claude Code reads your login on your computer. {SITE_NAME} never stores it or sends it anywhere, and there
            is no {SITE_NAME} server.
          </li>
          <li>
            Each person runs their own copy on their own plan. No one&rsquo;s requests go through anyone else&rsquo;s
            account.
          </li>
          <li>
            If <code>ANTHROPIC_API_KEY</code> is set, {SITE_NAME} uses the key first. To use your plan instead, untick{' '}
            <strong className="lg-t">Use my API keys first</strong> in Settings → AI.
          </li>
          <li>
            Automatic runs stop at 10% of your week a day and 50% a week unless you change it, and Settings → AI shows
            how much of your plan {SITE_NAME} has used. See{' '}
            <Link className={LINK} to="/docs/settings/ai-usage-and-spend">
              AI usage and spend
            </Link>
            .
          </li>
        </UL>

        <h3 className="lg-h3">What Anthropic says</h3>
        <P>Anthropic recommends API keys for products built on its Agent SDK, which {SITE_NAME} is:</P>
        <Quote>
          {`Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users.`}
        </Quote>
        <Quote>
          Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the
          Agent SDK.
        </Quote>
        <P>
          {SITE_NAME} offers no Claude login of its own and routes no one&rsquo;s requests: you run it, on your own
          plan. Anthropic also says it may bill third-party tools&rsquo; use separately instead of counting it against your
          plan&rsquo;s limits (
          <a className={LINK} href={A_HELP} target="_blank" rel="noreferrer noopener">
            Log in to your Claude account
          </a>
          ). Max, Ultra and Team plans now include a monthly API allowance that also covers the Agent SDK on an API key from
          your linked Claude Console organisation (
          <a className={LINK} href={A_SDK_PLAN} target="_blank" rel="noreferrer noopener">
            Use the Claude Agent SDK with your Claude plan
          </a>
          ). If Anthropic tells us this use is not allowed, we will change {SITE_NAME} and this page.
        </P>
        <P>
          To set up either route, see{' '}
          <Link className={LINK} to="/docs/integrations/claude">
            Set up Claude
          </Link>
          .
        </P>
      </LegalSection>
    </LegalPage>
  );
}
