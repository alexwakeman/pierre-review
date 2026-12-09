import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { Link } from '../router';
import { SITE_NAME } from '../lib/site';
import { ENSEMBLE_ADDS, TRADEMARK_LINE, VENDORS, comparePath, type ComparePage } from '../lib/compare';
import { CompareTable, SourceList, WorkedExample, checkedLine } from '../components/compare';
import { useReveal } from '../components/board/useReveal';
import './pricing.css';

// ---------------------------------------------------------------------------
// One product beside Ensemble: /compare/<slug>, one page per entry of COMPARE_PAGES
// (lib/compare.ts). "CodeRabbit or Ensemble?" is a question people search for by name, and
// the one long /compare table could only answer it as a column among five.
//
// ⚠ NOTHING ABOUT THE OTHER PRODUCT IS WRITTEN HERE. The table cells, the lines under "where
// it is stronger", the sources and their dates all come from lib/compare.ts; read the rules
// at the top of that file (comparative advertising) before changing one.
//
// Same layout as /compare and the pricing page (./pricing.css, `.lb.pricing`).
// ---------------------------------------------------------------------------

export default function CompareVendor({ page }: { page: ComparePage }): JSX.Element {
  useSeo(seoFor(comparePath(page.slug)));
  const ref = useReveal<HTMLDivElement>();
  const names = page.vendors.map((id) => VENDORS[id].name);

  return (
    <div className="lb pricing" ref={ref}>
      <section className="board p-head" aria-labelledby="cv-h1">
        <div className="tile p-name">
          <h1 id="cv-h1">{page.h1}</h1>
          <p className="p-lead">
            {page.lead} Every fact about {names.length > 1 ? 'them' : names[0]} is from{' '}
            {names.length > 1 ? 'their' : 'its'} own pages. {checkedLine(page.vendors)} Prices change; follow the
            links before you decide.
          </p>
        </div>
      </section>

      <section className="section board p-vendor" aria-label="Comparison">
        <CompareTable vendors={page.vendors} rows={page.rows} label={page.h1} />
      </section>

      {page.example && <WorkedExample />}

      <section className="section board p-facts" aria-label="What differs">
        <div className="tile verdigris rise">
          <h2>What {SITE_NAME} adds</h2>
          <ul className="p-list">
            {[...ENSEMBLE_ADDS, ...(page.extraAdds ?? [])].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="tile lapis rise">
          <h2>{page.theirsHeading}</h2>
          <ul className="p-list">
            {page.theirs.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        {page.together ? (
          <div className="tile rise">
            <h2>Use them together</h2>
            <p>
              {page.together} <Link to="/bots">What your review bots are worth</Link>.
            </p>
          </div>
        ) : (
          <div className="tile rise">
            <h2>Try it beside what you have</h2>
            <p>
              {SITE_NAME} installs nothing on your GitHub organisation, so it runs next to any other review.{' '}
              <Link to="/docs/getting-started/install-and-run">Install and run</Link>.
            </p>
          </div>
        )}
      </section>

      <section className="section board p-vendor" aria-label="Sources">
        <div className="tile rise">
          <h2>Sources</h2>
          <SourceList vendors={page.vendors} />
          <p>{TRADEMARK_LINE}</p>
          <p>
            <Link to="/compare">Every comparison on one page →</Link>
          </p>
        </div>
      </section>
    </div>
  );
}
