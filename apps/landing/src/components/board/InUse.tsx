import { Link } from '../../router';
import { SITE_NAME } from '../../lib/site';

// IN USE: the one statement of who uses Ensemble today, on the home page between review as
// an ensemble and "Why Ensemble".
//
// ⚠ IT IS FIRST-PARTY, AND SAYS SO: the team is the builder's own. The sentence is the
// builder's, word for word (2026-12-09): five independent consultants, a full-stack web
// application, the whole team, lead time, the developers' praise. Do not reword it, add a
// figure or a name the team has not supplied, or word it as an independent customer's account.
//
// The link under it goes to the ONE measured result on the site (pages/Reporting.tsx #proof).
// ⚠ It is worded as "one project", never as this team's: the two statements were supplied
// separately and neither says they are the same people.

export function InUse(): JSX.Element {
  return (
    <section className="section board inuse" aria-label={`Who uses ${SITE_NAME}`}>
      <div className="tile rise">
        <p className="k">In use</p>
        <p className="say">
          {SITE_NAME} is used by its builder&rsquo;s own team: five independent consultants on a full-stack web
          application. The whole team runs it. Lead time is much shorter, and the developers have given overwhelming
          praise.
        </p>
        <p className="more">
          <Link to="/reporting#proof">One project&rsquo;s measured result →</Link>
        </p>
      </div>
    </section>
  );
}
