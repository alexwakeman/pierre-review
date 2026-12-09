import { Link } from '../../router';
import { FREE_TEAM_SIZE, INSTALL_COMMAND } from '../../lib/site';
import { LOWEST_PRICE_GBP, formatGbp } from '../../lib/licence';
import { CopyCommand } from './CopyCommand';

/** The close (#run, where the header's "Run it now" lands). It scrolls over the ring
 *  coming apart, pinned behind it after "Dependency updates, handled" (pages/Home.tsx). */
export function Close(): JSX.Element {
  return (
    <section id="run" className="section board close" aria-labelledby="run-h">
      <div className="tile gold mid rise">
        <h2 id="run-h">From ticket to merged, on your machine.</h2>
        <div className="cmd">
          <CopyCommand />
          <code>{INSTALL_COMMAND}</code>
        </div>
      </div>
      <div className="tile lapis side rise">
        <p>One command starts the dashboard. Reviews need your Claude Code or ChatGPT sign-in, or an API key; builds and fixes also need a container runtime.</p>
        <p>
          Free for up to {FREE_TEAM_SIZE} people. From {formatGbp(LOWEST_PRICE_GBP)} a year for a larger team.{' '}
          <Link to="/pricing">See the prices →</Link>
        </p>
        <p>
          <Link to="/docs/getting-started/install-and-run">Install and run →</Link>
        </p>
      </div>
    </section>
  );
}
