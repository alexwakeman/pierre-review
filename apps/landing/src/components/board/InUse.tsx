import { SITE_NAME } from '../../lib/site';

// IN USE: who uses Ensemble today and what it changed for them, on the home page between
// review as an ensemble and "Why Ensemble". Three tiles: the statement, the measured figure,
// and the account behind the figure with how it was measured.
//
// ⚠ IT IS FIRST-PARTY, AND SAYS SO: the team is the builder's own. The sentence is the
// builder's, word for word (2026-12-09): five independent consultants, a full-stack web
// application, the whole team, lead time, the developers' praise. Do not reword it, add a
// figure or a name the team has not supplied, or word it as an independent customer's account.
//
// THE FIGURES ARE HERE, NOT ON /reporting (moved 2026-12-09, at the builder's request, as the
// measure of the impact on that team): this is where a reader asks "does it work?". They are
// the ONLY measured result on the site, and each word is the builder's: the figure, the
// account ("the developer working on a UK government project") and the line that says how
// it was measured. ⚠ Keep all three together, and keep the source line: a figure without the
// month, the population and the instrument is a claim, not a measurement. Change a number
// only when the builder supplies the new one with its source.
// The account tile keeps `id="proof"`: /reporting and /about link to `/#proof`.

export function InUse(): JSX.Element {
  return (
    <section className="section board inuse" aria-label={`Who uses ${SITE_NAME}`}>
      <div className="tile iu-who rise">
        <p className="k">In use</p>
        <p className="say">
          {SITE_NAME} is used by its builder&rsquo;s own team: five independent consultants on a full-stack web
          application. The whole team runs it. Lead time is much shorter, and the developers have given overwhelming
          praise.
        </p>
      </div>
      <div className="tile lapis iu-big rise">
        <p className="iu-fig">
          42 min<span> to merge half of pull requests in October, from about 7 h in September</span>
        </p>
      </div>
      <div className="tile iu-proof rise" id="proof">
        <h2>Faster reviews, fewer bottlenecks</h2>
        <p>
          From the developer working on a UK government project: {SITE_NAME} took over the reviews in October. Half of
          the project&rsquo;s pull requests now merge within an hour of working time, and twice as many land each week.
          Apart from their own AI usage, it cost nothing extra.
        </p>
        <p className="src">
          Measured by {SITE_NAME}&rsquo;s Chronology report: merged pull requests by people, working hours, September
          vs October 2026 after {SITE_NAME} auto-review introduced.
        </p>
      </div>
    </section>
  );
}
