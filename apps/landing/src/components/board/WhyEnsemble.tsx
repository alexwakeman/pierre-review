import { Link } from '../../router';
import { SITE_NAME } from '../../lib/site';

// "Why Ensemble": six tiles, on the home page (after review as an ensemble) and on
// /everything-else. They answer what a team lead asks about a review tool that runs on
// people's own machines instead of a vendor's cloud.
//
// ⚠ EVERY TILE IS A PRODUCT FACT:
//   · "It runs when a computer is on" says the cost of running locally, plainly: nothing
//     reviews while every copy is off. docs/TEAM-REVIEW.md § 3: one review per model per
//     commit across the team (whoever's Ensemble is running takes it), and a copy that
//     starts again catches up on what it missed.
//   · "Keep the bot you have" is Bots Monitoring (pages/Compare.tsx "Use them together").
//   · "On your machine": the code goes to the reader's own AI provider and nowhere else
//     (pages/Trust.tsx "Where your data goes").

export function WhyEnsemble(): JSX.Element {
  return (
    <section className="section chapter why" aria-labelledby="why-h">
      <div className="chap minor rise">
        <h2 id="why-h">Why {SITE_NAME}</h2>
        <p>Built to fit how your team already works.</p>
      </div>
      <div className="board why4">
        <div className="tile rise">
          <h3>On your machine</h3>
          <p>Your code stays on your team&rsquo;s machines and goes only to your own AI provider. No hosted service, no sign-in.</p>
          <p className="more">
            <Link to="/trust">Security and trust →</Link>
          </p>
        </div>
        <div className="tile rise">
          <h3>It runs when a computer is on</h3>
          <p>
            Reviews run while a teammate&rsquo;s {SITE_NAME} is running: whoever is online takes the commit. A computer
            that was off catches up when it starts.
          </p>
        </div>
        <div className="tile rise">
          <h3>Keep the bot you have</h3>
          <p>
            {SITE_NAME} reads the comments CodeRabbit, Copilot and other review bots leave, and shows which ones a
            person still needs to read.
          </p>
          <p className="more">
            <Link to="/compare">How it compares →</Link>
          </p>
        </div>
        <div className="tile rise">
          <h3>Nothing to migrate</h3>
          <p>
            Uses your <code>gh</code> login, your CI and your tracker as they are.
          </p>
        </div>
        <div className="tile rise">
          <h3>Your AI plan</h3>
          <p>Runs on the Claude or ChatGPT plan you already pay for, or an API key. Set a daily and a weekly quota and it stops there.</p>
          <p className="more">
            <Link to="/docs/settings/ai-usage-and-spend#spend-budget">Set a budget →</Link>
          </p>
        </div>
        <div className="tile rise">
          <h3>You stay in charge</h3>
          <p>
            Nothing is posted or pushed until you press the button, or switch it on. Keep a person on every verdict, or
            let low-impact changes through.
          </p>
        </div>
      </div>
    </section>
  );
}
