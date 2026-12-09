import { SITE_NAME } from '../../lib/site';

// IN USE: the one statement of who uses Ensemble today, on the home page between review as
// an ensemble and "Why Ensemble".
//
// ⚠ IT IS FIRST-PARTY, AND SAYS SO: the team is the builder's own. Every word is what the
// builder reported (2026-12): a group of independent consultants on one complex project; the
// whole team uses it; lead time and developer satisfaction both improved. No figure is given
// because none was measured for publication. Do not add a number, a name or a quotation that
// the team has not supplied, and do not word it as an independent customer's account.

export function InUse(): JSX.Element {
  return (
    <section className="section board inuse" aria-label={`Who uses ${SITE_NAME}`}>
      <div className="tile rise">
        <p className="k">In use</p>
        <p className="say">
          {SITE_NAME} is used by its builder&rsquo;s own team: independent consultants on one complex project. The
          whole team runs it. Lead time is much shorter, and the developers are happier.
        </p>
      </div>
    </section>
  );
}
