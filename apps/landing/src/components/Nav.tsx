import { Link, useRoute } from '../router';
import { SITE_NAME } from '../lib/site';

// ---------------------------------------------------------------------------
// The header, as three tiles of the board (styles: .lb-nav in board.css): a black
// tile carrying the mark and the name, a surface tile with the eight links (five pages, Docs, Compare, Pricing), and a flat
// gold "Run it now" tile that lands on the home page's run section.
//
// The active page is marked by a gold underline on its link (aria-current="page").
// The home page and the legal pages match no link, so nothing is marked there.
//
// There is no sign-in. Ensemble has no hosted app and no accounts.
//
// NO MOBILE DRAWER. On a phone the link tile is hidden, as in the design, and the
// same links follow as a second row of small text under the tiles. A modal
// drawer is a box this design does not need.
// ---------------------------------------------------------------------------

const NAV_LINKS = [
  // Review leads (the product's first chapter): how each teammate's local agent joins one
  // review, with GitHub as the source of truth.
  { to: '/ensemble-review', label: 'Ensemble review' },
  // Ticket to pull request, second.
  { to: '/build', label: 'Build' },
  { to: '/automation', label: 'Automation' },
  // The pull request dashboard (Open pull requests, Pending), then reporting and metrics.
  // They were one link, "Everything else", which named neither. Review bots (/bots) is
  // reached from Reporting, Compare and the footer.
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/reporting', label: 'Reporting' },
  // The documentation: every screen of the app, Settings, integrations, security, the changelog.
  { to: '/docs', label: 'Docs' },
  // Compare is in the header: "why not the review I already have?" is the first thing a team
  // lead asks, and this page answers it with each vendor's own facts.
  { to: '/compare', label: 'Compare' },
  // Pricing is how an organisation with more than three people gets a licence: each band's
  // button leads to the checkout or the contact form. Contact itself is in the footer.
  { to: '/pricing', label: 'Pricing' },
];

// The legacy aliases render a surviving page (App.tsx), so the header has to light up
// the link that page belongs to — otherwise a visitor on /insights sees a page with no
// nav item marked.
//
// ⚠ THIS TABLE MUST TRACK THE ALIASES IN App.tsx. It previously mapped /insights and
// /reviews onto a `/pro` nav link that no longer exists, so it had been inert since the
// restructure — a mapping is only alive while its `to` is in NAV_LINKS.
const ALIAS_OF: Record<string, string> = {
  '/everything-else': '/reporting',
  '/for-managers': '/reporting',
  '/pro': '/reporting',
  '/insights': '/reporting',
  '/reviews': '/reporting',
  // Review bots has no link of its own: it is the second half of the reporting story.
  '/bots': '/reporting',
  '/how-it-works': '/reporting',
};

function isActive(path: string, to: string): boolean {
  if (to === '/docs') return path === '/docs' || path.startsWith('/docs/');
  // Each product's own comparison page (/compare/<slug>) belongs to Compare.
  if (to === '/compare') return path === '/compare' || path.startsWith('/compare/');
  return path === to || ALIAS_OF[path] === to;
}

export default function Nav(): JSX.Element {
  const path = useRoute();

  const links = NAV_LINKS.map((l) => (
    <Link key={l.to} to={l.to} aria-current={isActive(path, l.to) ? 'page' : undefined}>
      {l.label}
    </Link>
  ));

  return (
    <header className="lb-nav">
      <nav aria-label="Primary">
        <div className="bar">
          <Link to="/" className="mark" aria-current={path === '/' ? 'page' : undefined}>
            {/* The Ensemble mark, rendered from packages/shared brand-mark.ts by scripts/make-favicons.mjs. */}
            <img src="/mark.svg" alt="" width={30} height={30} />
            {SITE_NAME}
          </Link>
          <div className="links">{links}</div>
          <Link to="/#run" className="go">
            Run it now
          </Link>
        </div>
        {/* Phones and narrow tablets (board.css shows it under 961px, where .links is hidden). */}
        <div className="links-sm">{links}</div>
      </nav>
    </header>
  );
}
