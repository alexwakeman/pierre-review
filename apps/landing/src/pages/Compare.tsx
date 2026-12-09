import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { Link } from '../router';
import { SITE_NAME } from '../lib/site';
import {
  COMPARE_PAGES,
  ENSEMBLE_ADDS,
  HOSTED,
  HOSTED_ROWS,
  OPEN_SOURCE,
  OPEN_SOURCE_ROWS,
  TRADEMARK_LINE,
  comparePath,
} from '../lib/compare';
import { CompareTable, SourceList, WorkedExample, checkedLine } from '../components/compare';
import { useReveal } from '../components/board/useReveal';
import './pricing.css';

// ---------------------------------------------------------------------------
// Compare — Ensemble beside the hosted reviews (a per-seat review bot and the reviews built
// into GitHub, Claude and ChatGPT) and the open-source ones a team runs itself. Each product
// also has a page of its own (pages/CompareVendor.tsx), linked from the cards here.
//
// ⚠ COMPARATIVE ADVERTISING: every fact about another product lives in lib/compare.ts, with
// its source and the date it was checked. Read the rules at the top of that file before
// changing a word here. "Where the others are stronger" is part of the page, not an
// afterthought.
//
// Reuses the pricing page's layout (./pricing.css, `.lb.pricing`).
// ---------------------------------------------------------------------------

export default function Compare(): JSX.Element {
  useSeo(seoFor('/compare'));
  const ref = useReveal<HTMLDivElement>();

  return (
    <div className="lb pricing" ref={ref}>
      <section className="board p-head" aria-labelledby="cmp-h1">
        <div className="tile p-name">
          <h1 id="cmp-h1">{SITE_NAME} beside the AI code review you may already have</h1>
          <p className="p-lead">
            How {SITE_NAME} compares with a per-seat review bot, with the reviews built into GitHub, Claude and ChatGPT,
            and with the open-source tools you run yourself. Facts from each vendor&rsquo;s own pages, dated under each
            table. Prices change; follow the links before you decide.
          </p>
        </div>
      </section>

      <section className="section board p-vendor" aria-labelledby="cmp-hosted">
        <div className="tile rise">
          <h2 id="cmp-hosted">Hosted reviews</h2>
          <p>{checkedLine(HOSTED)}</p>
        </div>
        <CompareTable vendors={HOSTED} rows={HOSTED_ROWS} label="Ensemble beside the hosted reviews" />
      </section>

      <WorkedExample />

      <section className="section board p-vendor" aria-labelledby="cmp-oss">
        <div className="tile rise">
          <h2 id="cmp-oss">Open source, on your own model key</h2>
          <p>{checkedLine(OPEN_SOURCE)}</p>
        </div>
        <CompareTable
          vendors={OPEN_SOURCE}
          rows={OPEN_SOURCE_ROWS}
          label="Ensemble beside the open-source review tools"
        />
      </section>

      <section className="section board p-facts" aria-label="What differs">
        <div className="tile verdigris rise">
          <h2>What {SITE_NAME} adds</h2>
          <ul className="p-list">
            {ENSEMBLE_ADDS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="tile lapis rise">
          <h2>Where the others are stronger</h2>
          <ul className="p-list">
            <li>They run in the cloud, in CI or on a server, so reviews happen when nobody&rsquo;s computer is on.</li>
            <li>
              CodeRabbit, Copilot code review and Claude Code Review have one admin console, one bill and one policy
              for the whole organisation.
            </li>
            <li>
              Claude Code Review also works with GitHub Enterprise Server, and PR-Agent and Kodus with GitLab,
              Bitbucket and Azure DevOps. {SITE_NAME} works with GitHub.com only.
            </li>
            <li>
              PR-Agent, Kodus and Claude Code Action are open source. {SITE_NAME}&rsquo;s licence is not an open-source
              one.
            </li>
          </ul>
        </div>
        <div className="tile rise">
          <h2>Use them together</h2>
          <p>
            {SITE_NAME} reads the comments CodeRabbit, Copilot and other review bots leave, so you can keep the bot you have
            and see which of its comments a person still needs to read. <Link to="/bots">What your review bots are worth</Link>
            .
          </p>
        </div>
      </section>

      <section className="section board p-facts" aria-labelledby="cmp-each">
        <div className="tile rise p-wide">
          <h2 id="cmp-each">One at a time</h2>
        </div>
        {COMPARE_PAGES.map((page) => (
          <div key={page.slug} className="tile rise">
            <h3 className="p-card-h">
              <Link to={comparePath(page.slug)}>{page.h1} →</Link>
            </h3>
            <p>{page.card}</p>
          </div>
        ))}
      </section>

      <section className="section board p-vendor" aria-label="Sources">
        <div className="tile rise">
          <h2>Sources</h2>
          <SourceList vendors={[...HOSTED, ...OPEN_SOURCE]} />
          <p>{TRADEMARK_LINE}</p>
        </div>
      </section>
    </div>
  );
}
