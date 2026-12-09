import { Link } from '../../router';
import { FREE_TEAM_SIZE, INSTALL_COMMAND, NODE_MIN_VERSION, SITE_NAME } from '../../lib/site';
import { Arcs } from '../arcs/Arcs';
import type { Quarter } from '../arcs/geometry';
import { TicketCheckMock } from '../mock/build';
import { CopyCommand } from './CopyCommand';

// ---------------------------------------------------------------------------
// REVIEW LEADS, AND THE READER IS A TEAM LEAD: the claim is AI code review that knows the
// ticket and the team's docs. Under it, ONE line of the three facts that set it apart from a
// hosted review bot (where it runs, no bot seat, the free size), then the command and what
// it needs, then three points. No kicker. The team's docs, several repositories and how much
// runs on its own are the sections below, not the hero's; so are build and dependency updates.
//
// ⚠ THE H1 IS THE NAME AND THE CLAIM TOGETHER (two spans, two sizes). A search engine reads
// the h1 for what the page is about, and "Ensemble" alone says nothing; the claim says "AI
// code review", the words people search for. The name is still said ONCE. The page title
// (lib/routes.ts) and the social card (scripts/make-og-image.mjs) carry the same claim:
// change the three together.
//
// The hero, one screen: the name, the claim, the facts, the command, the points and
// Poincaré's line on the left; on the right, its picture: two banded quarters meeting at
// one point, warm (ember) beside cool (dusk), as on the cover of the Ensemble deck, and
// under them THE PRODUCT, doing what the claim says: one ticket's story check (each
// acceptance criterion with its status, and the docs check quoting the team's own page).
// That is the app's own screen as an HTML mock (TicketCheckMock, `short`: its criteria and
// docs groups only), so it is sharp at any size and costs no image. The arcs are ASSEMBLED
// from the first paint (no assembly offset); their bands draw in on load, then swell once
// (home.css). The story check is there from the first paint. Under
// 961px it sits below the words; at 760px and under (phones) the arcs are not drawn and the
// story check stays. The ring (Home.tsx) follows the hero, no longer behind it.
// ⚠ The command sits ABOVE the points so it is inside the first screen on a short laptop
// (1280×720); keep it there.
// ⚠ The line under the command names what `npx` needs BEFORE the reader runs it (the same two
// things as the docs' Install and run page). Without them the command fails at once.
//
// ⚠ "On your team's own machines" is exact: the app runs on each person's machine and talks
// only to GitHub, their tracker and their own AI provider.
// ⚠ "once across your team" is the claim rule (docs/TEAM-REVIEW.md § 3): one review per model
// per commit, whoever's Ensemble is running. Never "each teammate reviews every commit".
// The time it saves is said in words (what you no longer do), never as a number.
// "Decentralised" describes the REVIEW only (no orchestrator; GitHub is where teammates
// meet) — never the whole product.
// ---------------------------------------------------------------------------

// Two quarters on a 2:1 canvas that touch at its centre: the warm one rises from the
// bottom-left corner, the cool one hangs from the top-right corner.
const R = 480;
// dx/dy 0: the layers sit home, so the scroll-driven gather has nothing to move.
// ⚠ scripts/make-og-image.mjs draws the same PAIR on the social card: change both together.
const PAIR: Quarter[] = [
  { cx: 0, cy: R, R, corner: 'bl', run: 'ember', dx: 0, dy: 0 },
  { cx: 2 * R, cy: 0, R, corner: 'tr', run: 'dusk', dx: 0, dy: 0 },
];

// Three points, one line each: it reviews, it checks the ticket, it fixes.
// ⚠ Each line is a claim about the product: "Fixes what it finds" stays on AI Fix (a sandbox,
// the reader pushes); automatic fix and push are opt-in, said in the sections below.
const POINTS: [string, string][] = [
  ['Reviews every pull request.', 'Claude and Codex review each new commit separately, once across your team.'],
  ['Checks against the ticket.', 'Does the change do what the story asked, and nothing it didn’t?'],
  ['Fixes what it finds.', 'AI Fix writes the fix in a sandbox; you push it.'],
];

export function Hero(): JSX.Element {
  return (
    <section className="board hero" aria-label={SITE_NAME}>
      <div className="tile say">
        <h1>
          <span className="name">{SITE_NAME}</span>{' '}
          <span className="claim">AI code review that knows your tickets and your docs.</span>
        </h1>
        <p className="facts">
          Runs on your team’s own machines. No bot seat.{' '}
          <Link to="/pricing">Free for up to {FREE_TEAM_SIZE} people</Link>.
        </p>
        <div className="cmd">
          <CopyCommand />
          <code>{INSTALL_COMMAND}</code>
        </div>
        <p className="needs">
          Needs Node.js {NODE_MIN_VERSION} or later and the GitHub CLI, signed in.{' '}
          <Link to="/docs/getting-started/install-and-run">Install and run</Link>
        </p>
        <ul className="points">
          {POINTS.map(([head, text]) => (
            <li key={head}>
              <b>{head}</b> {text}
            </li>
          ))}
        </ul>
      </div>
      <figure className="tile motto">
        <div className="rule" aria-hidden="true" />
        <blockquote>
          {/* Poincaré's line (the English translation), shortened. */}
          <p>“It is the harmony of the diverse parts … that permits us to see both the ensemble and the details.”</p>
        </blockquote>
        <figcaption>
          <a href="https://en.wikipedia.org/wiki/Henri_Poincar%C3%A9" target="_blank" rel="noreferrer noopener">
            Henri Poincaré
          </a>
          , <cite>Science and Method</cite>, 1908
        </figcaption>
      </figure>
      <div className="hero-art">
        <div className="hero-arcs">
          <Arcs
            viewBox={`0 0 ${2 * R} ${R}`}
            quarters={PAIR}
            fit="meet"
            label="Two banded quarter-circles meeting at one point, one warm red to yellow, one cool plum to lime"
          />
        </div>
        <div className="hero-shot">
          <TicketCheckMock short />
        </div>
      </div>
    </section>
  );
}
