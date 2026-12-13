import { useCallback } from 'react';
import type { MouseEvent } from 'react';
import { Link } from '../router';
import { resetConsent } from '../lib/consent';
import { analyticsConfigured, revokeAnalytics } from '../lib/analytics';
import { LICENSE_URL, NPM_URL, REPO_URL } from '../lib/site';
import { VENDOR_LEGAL_LINE } from '../lib/licence';

// ---------------------------------------------------------------------------
// The footer, on the board's dark ground (styles: .lb-foot in board.css): 
// four columns of links, Poincaré's line and the picture credits,
// and a last line with the © and "Back to top".
//
// Two of these links are compliance, not decoration, and must stay on every page:
//
//   · "Cookie settings" is the consent-WITHDRAWAL control. GDPR requires
//     withdrawal to be as easy as granting and reachable from a persistent
//     place — not only from a banner that has already been dismissed.
//   · /privacy, /cookies and /terms.
//
// The docs (/docs/**) have no footer: DocsApp.tsx ends on one line that carries the
// same compliance links (DocsLegal), so they are still on every page.
// ---------------------------------------------------------------------------

/** "Cookie settings": clearing the stored choice re-shows the banner (CookieBanner listens for
 *  the consent event). Shared with the docs' legal line. */
export function changeCookieChoice(): void {
  revokeAnalytics();
  resetConsent();
}

export default function Footer(): JSX.Element {
  const backToTop = useCallback((e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }, []);

  return (
    <footer className="lb-foot">
      <div className="flinks">
        <div>
          <Link to="/dashboard">Pull request dashboard</Link>
          <Link to="/reporting">Reporting</Link>
          <Link to="/bots">Review bots</Link>
          <Link to="/bots#how-we-measure">How we measure</Link>
        </div>
        <div>
          <Link to="/docs">Docs</Link>
          <Link to="/docs/changelog">Changelog</Link>
          <Link to="/ensemble-review">Ensemble review</Link>
          <Link to="/build">Build</Link>
          <Link to="/automation">Automation</Link>
        </div>
        <div>
          <Link to="/about">About</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/pricing">Pricing</Link>
          <Link to="/trust">Security and trust</Link>
          <Link to="/compare">Compare</Link>
          <a href={REPO_URL} target="_blank" rel="noreferrer noopener">
            GitHub
          </a>
          <a href={NPM_URL} target="_blank" rel="noreferrer noopener">
            npm
          </a>
          <a href={LICENSE_URL} target="_blank" rel="noreferrer noopener">
            Licence
          </a>
        </div>
        <div>
          <Link to="/privacy">Privacy</Link>
          <Link to="/cookies">Cookies</Link>
          <Link to="/terms">Terms and conditions</Link>
          {/* Hidden when no measurement id is configured: there is no consent to withdraw. */}
          {analyticsConfigured() && (
            <button type="button" onClick={changeCookieChoice}>
              Cookie settings
            </button>
          )}
        </div>
        <div className="c">
          <figure className="motto">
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
          <p className="muted">Every picture here is drawn in code, from one banded quarter-circle.</p>
        </div>
      </div>

      <div className="last">
        <span>
          © 2026 {VENDOR_LEGAL_LINE}
        </span>
        <a className="btn" href="#" onClick={backToTop}>
          Back to top
        </a>
      </div>
    </footer>
  );
}
