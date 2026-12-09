import { FREE_TEAM_SIZE, SITE_NAME } from './site';
import { LOWEST_PRICE_GBP, formatGbp } from './licence';

// ---------------------------------------------------------------------------
// THE COMPARISON DATA: every fact the Compare pages state about another product, in ONE
// place. /compare (pages/Compare.tsx) and each /compare/<slug> page (pages/CompareVendor.tsx)
// read it, and so does the route table (lib/routes.ts) for their titles.
//
// ⚠ COMPARATIVE ADVERTISING (UK: the Business Protection from Misleading Marketing
// Regulations 2008, reg. 4): compare only material, verifiable features, never denigrate,
// and keep each claim checkable. So: every cell about another product is a fact from that
// vendor's OWN page, each vendor carries the date it was checked and its sources, and what
// the other product does better is part of every page. Re-check every cell of a vendor
// before changing its `checkedOn`; a price that moved makes the page misleading.
//
// ⚠ A FACT NOT FOUND ON THE VENDOR'S PAGE IS LEFT OUT, never filled in from memory. Two
// groups, two sets of rows, because the questions differ: a HOSTED review (who runs it,
// what is installed, how you pay) and an OPEN-SOURCE one you run yourself (its licence,
// whose AI account, which git hosts).
// ---------------------------------------------------------------------------

export type VendorId =
  | 'coderabbit'
  | 'copilot'
  | 'claude'
  | 'codex'
  | 'pr-agent'
  | 'kodus'
  | 'claude-code-action';

export type RowKey = 'runs' | 'installs' | 'pay' | 'when' | 'licence' | 'hosts';

export const ROW_LABEL: Record<RowKey, string> = {
  runs: 'Where the review runs',
  installs: 'What is installed on your GitHub organisation',
  pay: 'How you pay',
  when: 'When it reviews',
  licence: 'Licence',
  hosts: 'Git hosts',
};

/** The rows of each table, in order. */
export const HOSTED_ROWS: readonly RowKey[] = ['runs', 'installs', 'pay', 'when'];
export const OPEN_SOURCE_ROWS: readonly RowKey[] = ['runs', 'licence', 'pay', 'hosts', 'when'];

// CodeRabbit's Essentials price per developer a month (annual to monthly billing), as checked
// on its `checkedOn`. ONE place: the table cell and the worked example both read it.
export const CODERABBIT_ESSENTIALS_USD = { low: 24, high: 30 } as const;
const CR = CODERABBIT_ESSENTIALS_USD;

export interface Vendor {
  id: VendorId;
  /** The product's name, as its vendor writes it. */
  name: string;
  /** The date every cell below was checked against the vendor's own pages. */
  checkedOn: string;
  cells: Partial<Record<RowKey, string>>;
  sources: ReadonlyArray<{ label: string; href: string }>;
}

const CHECKED_NOV = '22 November 2026';
const CHECKED_DEC = '9 December 2026';

export const VENDORS: Record<VendorId, Vendor> = {
  coderabbit: {
    id: 'coderabbit',
    name: 'CodeRabbit',
    checkedOn: CHECKED_NOV,
    cells: {
      runs: 'CodeRabbit’s cloud (self-hosting on Enterprise)',
      installs: 'The CodeRabbit GitHub App',
      pay: `Per developer who opens pull requests: US$${CR.low}–${CR.high} a month (Essentials), US$48–60 (Team)`,
      when: 'When a pull request opens, then on new pushes (by default it pauses after 5 reviewed commits)',
    },
    sources: [
      { label: 'CodeRabbit pricing', href: 'https://www.coderabbit.ai/pricing' },
      { label: 'CodeRabbit: when reviews run', href: 'https://docs.coderabbit.ai/pr-reviews/when-reviews-run' },
    ],
  },
  copilot: {
    id: 'copilot',
    name: 'GitHub Copilot code review',
    checkedOn: CHECKED_NOV,
    cells: {
      runs: 'GitHub’s cloud',
      installs: 'Nothing extra; it is part of GitHub',
      pay: 'Copilot AI credits (US$0.01 each) plus GitHub Actions minutes for each review on a private repository',
      when: 'When requested, or automatically through a repository or organisation ruleset',
    },
    sources: [
      {
        label: 'GitHub: automatic Copilot code review',
        href: 'https://docs.github.com/en/copilot/how-tos/copilot-on-github/set-up-copilot/configure-automatic-review',
      },
      {
        label: 'GitHub: Copilot code review and Actions minutes',
        href: 'https://github.blog/changelog/2026-04-27-github-copilot-code-review-will-start-consuming-github-actions-minutes-on-june-1-2026/',
      },
    ],
  },
  claude: {
    id: 'claude',
    name: 'Claude Code Review',
    checkedOn: CHECKED_NOV,
    cells: {
      runs: 'Anthropic’s infrastructure',
      installs: 'The Claude GitHub App, installed by an owner',
      pay: 'Token usage, billed to the organisation; Anthropic’s launch figure was US$15–25 a review on average',
      when: 'After every push by default, for a newly added repository',
    },
    sources: [
      { label: 'Claude Code Review documentation', href: 'https://code.claude.com/docs/en/code-review' },
      { label: 'Claude Code Review costs', href: 'https://code.claude.com/docs/en/code-review-costs' },
      { label: 'Anthropic: Code Review launch', href: 'https://claude.com/blog/code-review' },
    ],
  },
  // OpenAI's pages call the GitHub review a "cloud-based" feature and list it under the Plus
  // plan; they do not say more about where it runs, so the cell does not either.
  codex: {
    id: 'codex',
    name: 'Codex code review',
    checkedOn: CHECKED_DEC,
    cells: {
      runs: 'In the cloud: OpenAI lists it among Codex’s cloud-based integrations',
      installs: 'A GitHub repository connected to Codex',
      pay: 'Part of a ChatGPT plan: automatic code review is listed from Plus (US$20 a month), and reviews through GitHub count as Code Review usage. Not available on an API key',
      when: 'When someone comments @codex review, or on each pull request once automatic review is on',
    },
    sources: [
      { label: 'OpenAI: Codex code review in GitHub', href: 'https://learn.chatgpt.com/docs/third-party/github' },
      { label: 'OpenAI: Codex pricing', href: 'https://learn.chatgpt.com/docs/pricing' },
      { label: 'OpenAI: Code review', href: 'https://learn.chatgpt.com/docs/code-review' },
    ],
  },
  'pr-agent': {
    id: 'pr-agent',
    name: 'PR-Agent',
    checkedOn: CHECKED_DEC,
    cells: {
      runs: 'Where you run it: a GitHub Action, the command line, Docker or your own server',
      licence: 'Open source (MIT)',
      pay: 'Free software; AI usage on your own model key',
      hosts: 'GitHub, GitLab, Bitbucket, Azure DevOps and Gitea',
      when: 'From a workflow when a pull request opens, or when someone comments /review',
    },
    sources: [{ label: 'PR-Agent on GitHub', href: 'https://github.com/qodo-ai/pr-agent' }],
  },
  kodus: {
    id: 'kodus',
    name: 'Kodus',
    checkedOn: CHECKED_DEC,
    cells: {
      runs: 'Your own server with Docker, or Kodus Cloud',
      licence: 'Open source (AGPLv3)',
      pay: 'Community is free with your own API key; Teams is US$10 per developer a month plus tokens (US$8 billed yearly)',
      hosts: 'GitHub, GitLab, Bitbucket, Azure DevOps and Forgejo',
      when: 'When a pull request opens or gets new commits, or when someone comments @kody review',
    },
    sources: [
      { label: 'Kodus on GitHub', href: 'https://github.com/kodustech/kodus-ai' },
      { label: 'Kodus pricing', href: 'https://kodus.io/pricing/' },
      { label: 'Kodus: how a review runs', href: 'https://docs.kodus.io/en/how_to_use/code_review/flow' },
    ],
  },
  'claude-code-action': {
    id: 'claude-code-action',
    name: 'Claude Code Action',
    checkedOn: CHECKED_DEC,
    cells: {
      runs: 'Your own GitHub Actions runner',
      licence: 'Open source (MIT)',
      pay: 'Free software; AI usage on an Anthropic API key, Amazon Bedrock, Google Vertex AI or Microsoft Foundry',
      hosts: 'GitHub',
      when: 'When someone mentions @claude, or from a workflow that reviews every pull request opened or updated',
    },
    sources: [
      { label: 'Claude Code Action on GitHub', href: 'https://github.com/anthropics/claude-code-action' },
      {
        label: 'Claude Code Action: automatic PR code review',
        href: 'https://github.com/anthropics/claude-code-action/blob/main/docs/solutions.md',
      },
    ],
  },
};

/** Ensemble's own cell for each row. Product facts: keep them the app's (docs/, pages/Trust.tsx). */
export const ENSEMBLE_CELLS: Record<RowKey, string> = {
  runs: 'On your own computer',
  installs: 'Nothing; it uses your own GitHub CLI sign-in',
  pay: `Free for up to ${FREE_TEAM_SIZE} people; then one licence a year for the organisation, from ${formatGbp(LOWEST_PRICE_GBP)} plus VAT. AI usage on your own Anthropic or OpenAI account`,
  when: 'When you press Review, or on each new commit once you switch auto review on',
  licence: `The source is public under the ${SITE_NAME} License, which is not an open-source licence`,
  hosts: 'GitHub.com, including Enterprise Cloud',
};

export const HOSTED: readonly VendorId[] = ['coderabbit', 'copilot', 'claude', 'codex'];
export const OPEN_SOURCE: readonly VendorId[] = ['pr-agent', 'kodus', 'claude-code-action'];

// What Ensemble adds beside ANY of them. Each line is a product fact (docs/CLAUDE-REVIEW.md,
// docs/PLATFORM.md § Bots Monitoring).
export const ENSEMBLE_ADDS: readonly string[] = [
  'Claude and Codex review the same change separately, and you get one merged list of findings.',
  'Each change is checked against its ticket’s acceptance criteria.',
  'It shows which of your review bot’s comments were acted on, and what each one cost.',
];

export interface ComparePage {
  /** The page lives at /compare/<slug>. */
  slug: string;
  vendors: readonly VendorId[];
  rows: readonly RowKey[];
  /** The <title> and the meta description (lib/routes.ts adds them to the route table). */
  title: string;
  description: string;
  /** The words on the card that links here from /compare. */
  card: string;
  h1: string;
  lead: string;
  /** "Where <they> are stronger": each a fact from the table, or one the page states of Ensemble. */
  theirsHeading: string;
  theirs: readonly string[];
  /** Extra lines for "What Ensemble adds", after ENSEMBLE_ADDS. */
  extraAdds?: readonly string[];
  /** Ensemble reads this product's comments (Bots Monitoring), so the page says so. */
  together?: string;
  /** The worked cost example (CodeRabbit only: the one per-seat price in the table). */
  example?: boolean;
}

const WHOLE_ORG = 'It has one admin console, one bill and one policy for the whole organisation.';
const TOGETHER = (name: string): string =>
  `${SITE_NAME} reads the comments ${name} leaves on your pull requests, so you can keep it and see which of its comments a person still needs to read.`;

export const COMPARE_PAGES: readonly ComparePage[] = [
  {
    slug: 'coderabbit',
    vendors: ['coderabbit'],
    rows: HOSTED_ROWS,
    title: `${SITE_NAME} vs CodeRabbit: AI code review on your own machine`,
    description: `A CodeRabbit alternative that runs on your own computer: where each review runs, what is installed on GitHub, how you pay and when it reviews.`,
    card: 'A hosted review bot, priced per developer.',
    h1: `${SITE_NAME} and CodeRabbit`,
    lead: `CodeRabbit is a hosted review bot, priced per developer. ${SITE_NAME} runs on each person’s own computer, on the AI plan they already have.`,
    theirsHeading: 'Where CodeRabbit is stronger',
    theirs: ['It runs in CodeRabbit’s cloud, so reviews happen when nobody’s computer is on.', WHOLE_ORG],
    together: TOGETHER('CodeRabbit'),
    example: true,
  },
  {
    slug: 'copilot-code-review',
    vendors: ['copilot'],
    rows: HOSTED_ROWS,
    title: `${SITE_NAME} vs GitHub Copilot code review`,
    description: `${SITE_NAME} beside GitHub Copilot code review: where each AI code review runs, what is installed on GitHub, how you pay and when it reviews.`,
    card: 'The review built into GitHub.',
    h1: `${SITE_NAME} and GitHub Copilot code review`,
    lead: `Copilot code review is built into GitHub and runs in GitHub’s cloud. ${SITE_NAME} runs on each person’s own computer, with Claude and Codex.`,
    theirsHeading: 'Where Copilot code review is stronger',
    theirs: [
      'It is part of GitHub: there is nothing extra to install.',
      'It runs in GitHub’s cloud, so reviews happen when nobody’s computer is on.',
      'A ruleset can switch it on for a whole repository or organisation.',
    ],
    together: TOGETHER('Copilot'),
  },
  {
    slug: 'claude-code-review',
    vendors: ['claude'],
    rows: HOSTED_ROWS,
    title: `${SITE_NAME} vs Claude Code Review`,
    description: `${SITE_NAME} beside Anthropic’s Claude Code Review: where each AI code review runs, what is installed on GitHub, how you pay and when it reviews.`,
    card: 'Anthropic’s hosted review, billed by token usage.',
    h1: `${SITE_NAME} and Claude Code Review`,
    lead: `Claude Code Review runs on Anthropic’s infrastructure and bills token usage to the organisation. ${SITE_NAME} runs Claude on each person’s own computer, on their own Claude plan or API key.`,
    theirsHeading: 'Where Claude Code Review is stronger',
    theirs: [
      'It runs on Anthropic’s infrastructure, so reviews happen when nobody’s computer is on.',
      WHOLE_ORG,
      `It also works with GitHub Enterprise Server. ${SITE_NAME} works with GitHub.com only.`,
    ],
  },
  {
    slug: 'codex-code-review',
    vendors: ['codex'],
    rows: HOSTED_ROWS,
    title: `${SITE_NAME} vs Codex code review`,
    description: `${SITE_NAME} beside OpenAI’s Codex code review in GitHub: where each AI code review runs, what is connected to GitHub, how you pay and when it reviews.`,
    card: 'OpenAI’s review in GitHub, part of a ChatGPT plan.',
    h1: `${SITE_NAME} and Codex code review`,
    lead: `Codex reviews pull requests in GitHub as a cloud feature of a ChatGPT plan. ${SITE_NAME} runs Codex on your own computer, on the same ChatGPT plan, beside Claude.`,
    theirsHeading: 'Where Codex code review is stronger',
    theirs: [
      'It is a cloud feature, so reviews happen when nobody’s computer is on.',
      'It comes with a ChatGPT plan, with nothing to run yourself.',
    ],
    extraAdds: ['It runs Codex too, on your ChatGPT plan, so you keep Codex and add a second reviewer.'],
  },
  {
    slug: 'open-source',
    vendors: OPEN_SOURCE,
    rows: OPEN_SOURCE_ROWS,
    title: `${SITE_NAME} vs open-source AI code review: PR-Agent, Kodus and more`,
    description: `${SITE_NAME} beside PR-Agent, Kodus and Claude Code Action: where each AI code review runs, its licence, whose AI account it uses and which git hosts it supports.`,
    card: 'PR-Agent, Kodus and Claude Code Action, on your own model key.',
    h1: `${SITE_NAME} and open-source AI code review`,
    lead: `PR-Agent, Kodus and Claude Code Action are open source and use your own model key, and you can run each one yourself. ${SITE_NAME} also runs on your own AI account, on each person’s computer; its source is public, but its licence is not an open-source one.`,
    theirsHeading: 'Where they are stronger',
    theirs: [
      `They are open source (MIT or AGPLv3). ${SITE_NAME}’s licence is not an open-source one.`,
      `PR-Agent and Kodus also work with GitLab, Bitbucket and Azure DevOps. ${SITE_NAME} works with GitHub.com only.`,
      'They run in CI or on a server, so reviews happen when nobody’s computer is on.',
    ],
    extraAdds: ['There is no runner or server to set up: one command starts it on your computer.'],
  },
];

export const COMPARE_ROOT = '/compare';
export const comparePath = (slug: string): string => `${COMPARE_ROOT}/${slug}`;

export function comparePageFor(path: string): ComparePage | null {
  return COMPARE_PAGES.find((p) => comparePath(p.slug) === path) ?? null;
}

/** The distinct "checked on" dates of a set of vendors, in the order given. */
export function checkedDates(ids: readonly VendorId[]): string[] {
  return [...new Set(ids.map((id) => VENDORS[id].checkedOn))];
}

export const TRADEMARK_LINE = `CodeRabbit, GitHub Copilot, Claude, Codex, ChatGPT, PR-Agent and Kodus are trademarks of their owners. ${SITE_NAME} is not affiliated with them.`;
