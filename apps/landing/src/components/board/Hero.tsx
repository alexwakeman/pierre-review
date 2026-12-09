import { Link } from '../../router';
import { FREE_TEAM_SIZE, INSTALL_COMMAND, SITE_NAME } from '../../lib/site';
import { Arcs } from '../arcs/Arcs';
import type { Quarter } from '../arcs/geometry';
import { CopyCommand } from './CopyCommand';

// ---------------------------------------------------------------------------
// REVIEW LEADS, AND THE READER IS A TEAM LEAD: the claim is automated review that knows the
// ticket and the team's docs. Under it, ONE line of the three facts that set it apart from a
// hosted review bot (where it runs, no bot seat, the free size), then the command, then
// three points. No kicker. The name is said ONCE, in the h1. The team's docs, several
// repositories and how much runs on its own are the sections below, not the hero's; so are
// build and dependency updates.
//
// The hero, one screen: the product's name, the claim, the facts, the command, the points
// and Poincaré's line on the left; on the right, its own picture: two banded quarters
// meeting at one point, warm (ember) beside cool (dusk), as on the cover of the Ensemble
// deck. It is shown ASSEMBLED from the first paint (no assembly offset) and only fades in
// (home.css). It sits on the right, centred top to bottom in the first screen. Under 961px
// it sits below the words; at 760px and under (phones) it is not drawn. The ring (Home.tsx)
// follows the hero, no longer behind it.
// ⚠ The command sits ABOVE the points so it is inside the first screen on a short laptop
// (1280×720); keep it there.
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
        <h1>{SITE_NAME}</h1>
        <p className="claim">Automated code review that knows your tickets and your docs.</p>
        <p className="facts">
          Runs on your team’s own machines. No bot seat.{' '}
          <Link to="/pricing">Free for up to {FREE_TEAM_SIZE} people</Link>.
        </p>
        <div className="cmd">
          <CopyCommand />
          <code>{INSTALL_COMMAND}</code>
        </div>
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
        <Arcs
          viewBox={`0 0 ${2 * R} ${R}`}
          quarters={PAIR}
          fit="meet"
          label="Two banded quarter-circles meeting at one point, one warm red to yellow, one cool plum to lime"
        />
      </div>
    </section>
  );
}
