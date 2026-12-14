import { pushedCommitHref } from '../../lib/pushedSince.js';
import { safeExternalUrl } from '../../lib/ui.js';
import { cx, FOCUS_RING } from '../ui/cx.js';

// THE PR HEADER'S HEAD COMMIT (docs/FRONTEND.md § PrDetail → the header): the synced head, short (7
// characters, mono), right after the reach chip. Drawn as the review history's "Latest commit" is
// (TeamReviewLayout.tsx `HeadCommitLine`): a dotted underline, linked to the commit under the PR on
// GitHub, the full sha in its title. Nothing until the head is synced: unknown is never a placeholder.

export function PrHeadCommit({ sha, prUrl }: { sha: string | null | undefined; prUrl: string | null }): JSX.Element | null {
  if (sha == null || sha === '') return null;
  const short = sha.slice(0, 7);
  const href = safeExternalUrl(pushedCommitHref(prUrl, sha));
  return href != null ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={`${sha} on GitHub`}
      className={cx('shrink-0 rounded-ui font-mono text-ui-ink underline decoration-dotted underline-offset-2 hover:decoration-solid', FOCUS_RING)}
      data-testid="pr-header-head-commit"
    >
      {short}
    </a>
  ) : (
    <span className="shrink-0 font-mono text-ui-ink" title={sha} data-testid="pr-header-head-commit">
      {short}
    </span>
  );
}
