import { INSTALL_COMMAND, SITE_NAME } from '../../lib/site';
import { Arcs } from '../arcs/Arcs';
import type { Quarter } from '../arcs/geometry';
import { CopyCommand } from './CopyCommand';

// ---------------------------------------------------------------------------
// REVIEW LEADS: the claim is team-based automated review that knows the ticket and the team's docs;
// the points list what sets it apart, ending on automation the reader sets (a person can stay
// on every verdict). No kicker. The name is said ONCE, in the h1. Build and dependency
// updates are the page's later sections, not the hero's.
//
// The hero, one screen: the product's name, the claim, the command and Poincaré's line
// on the left; on the right, its own picture: two banded quarters meeting at one point,
// warm (ember) beside cool (dusk), as on the cover of the Ensemble deck. It is shown
// ASSEMBLED from the first paint (no assembly offset) and only fades in (home.css). It sits
// on the right, centred top to bottom in the first screen. Under 961px it sits below the words; at 760px and under
// (phones) it is not drawn. The ring (Home.tsx) follows the hero, no longer behind it.
//
// ⚠ "On your machine" is the claim, and it is exact: the app runs on each person's
// machine and talks only to GitHub, their tracker and their own AI provider. The voice is
// ONE PERSON's (it works as well alone); teammates are something that also works.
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

// What sets the review apart, one line each; the last says the automation is the reader's to set.
// ⚠ Each line is a claim about the product: "Fixes what it finds" stays on AI Fix (a sandbox,
// the reader pushes); automatic fix and push are opt-in, which the last line covers.
const POINTS: [string, string][] = [
  ['Reviews every pull request.', 'You and your teammates’ Claude and Codex review each new commit.'],
  ['Checks against the ticket.', 'Does the change do what the story asked, and nothing it didn’t?'],
  ['Reads your team’s docs.', 'Your architecture notes and standards inform each review.'],
  ['Sees across repositories.', 'A ticket spread over several repos is reviewed as one change.'],
  ['Fixes what it finds.', 'AI Fix writes the fix in a sandbox; you push it.'],
  ['You set how much runs on its own.', 'Keep a person on every verdict, or let low-impact changes through.'],
];

export function Hero(): JSX.Element {
  return (
    <section className="board hero" aria-label={SITE_NAME}>
      <div className="tile say">
        <h1>{SITE_NAME}</h1>
        <p className="claim">Team-based automated code review that knows your tickets and your docs.</p>
        <ul className="points">
          {POINTS.map(([head, text]) => (
            <li key={head}>
              <b>{head}</b> {text}
            </li>
          ))}
        </ul>
        <div className="cmd">
          <CopyCommand />
          <code>{INSTALL_COMMAND}</code>
        </div>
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
