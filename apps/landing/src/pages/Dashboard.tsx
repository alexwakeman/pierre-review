import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { Link } from '../router';
import { useReveal } from '../components/board/useReveal';
import { OpenPrsMock } from '../components/mock/openPrs';
import { PendingListMock } from '../components/mock/home';
import { Faq } from '../components/board/Faq';
import { Close } from '../components/board/Close';
import './home.css';

// ---------------------------------------------------------------------------
// The pull request dashboard (/dashboard): the two screens a team opens Ensemble on, and the
// part of the product that needs no AI account. Open pull requests, grouped by ticket (the
// clickable OpenPrsMock with its drawer, at #open-prs), then Pending (PendingListMock), then
// the questions and the close.
//
// It was the first section of "Everything else" (2026-11), whose URL and title said nothing
// of it. ⚠ Every sentence is a product fact: Open pull requests is where the app starts and
// each row's "can it land" is the merge verdict (docs/MERGE-CI-TRUNK.md); Pending's My Turn is
// the ball rule (docs/BACKEND.md § My Turn), and Waiting on others counts working hours.
// "No AI account" is the close's own fact: one command starts the dashboard, and only
// reviews, fixes and builds need a sign-in.
// ---------------------------------------------------------------------------

export default function Dashboard(): JSX.Element {
  useSeo(seoFor('/dashboard'));
  const ref = useReveal<HTMLDivElement>();
  return (
    <div className="lb home" ref={ref}>
      {/* The page's first section carries its one h1. */}
      <section id="open-prs" className="section chapter ee-head" aria-labelledby="op-h">
        <div className="chap">
          <h1 id="op-h">Pull request dashboard</h1>
          <p>
            Every open pull request across your repositories on one screen, grouped by its ticket. Each row says whether
            it can land. Open one to see why.
          </p>
        </div>
        <div className="op-mock rise">
          <OpenPrsMock />
        </div>
      </section>

      <section id="pending" className="section chapter" aria-labelledby="pd-h">
        <div className="chap rise">
          <h2 id="pd-h">What needs you next</h2>
          <p>
            Pending lists the pull requests that are waiting on you. Waiting on others lists yours that are with someone
            else, and for how many working hours.
          </p>
        </div>
        <div className="op-mock rise">
          <PendingListMock />
        </div>
      </section>

      <section className="section chapter" aria-labelledby="db-more-h">
        <div className="chap minor rise">
          <h2 id="db-more-h">No AI account needed</h2>
          <p>
            One command starts the dashboard, on your own GitHub sign-in. Add your Claude or ChatGPT sign-in when you
            want reviews and fixes.
          </p>
        </div>
        <div className="board why4">
          <div className="tile rise">
            <h3>Grouped by ticket</h3>
            <p>Pull requests for one story sit together, across every repository it touches.</p>
            <p className="more">
              <Link to="/docs/open-pull-requests/overview">Open pull requests →</Link>
            </p>
          </div>
          <div className="tile rise">
            <h3>Can it land?</h3>
            <p>Review, CI, threads and conflicts, read from GitHub and answered in one line for each pull request.</p>
            <p className="more">
              <Link to="/docs/merging/can-it-land">Can it land →</Link>
            </p>
          </div>
          <div className="tile rise">
            <h3>Then the reports</h3>
            <p>Where the hours go, sprint by sprint, counted from the same pull requests.</p>
            <p className="more">
              <Link to="/reporting">Reporting and metrics →</Link>
            </p>
          </div>
        </div>
      </section>

      <Faq />
      <Close />
    </div>
  );
}
