import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { markdownFileLinkHref, rehypeDropRelativeImages } from '../../lib/markdownFile.js';
import { CodeIcon, EyeIcon } from '../Icons.js';
import { Markdown, type RehypePlugins } from '../Markdown.js';
import { FOCUS_RING, cx } from '../ui/cx.js';

// A MARKDOWN FILE, RENDERED — the pieces the Changes tab (diff/FileDiffView `MarkdownFileView`) and
// a repo's Code tab (Activity/RepoCodeView) share, so the two read the same:
//
//   • `MarkdownViewToggle` — the file header's switch between rendered and plain text. Both tabs
//     drive the SAME remembered choice (`useMarkdownView`): one value for every Markdown file.
//   • `renderMarkdownFileLink` + `MARKDOWN_FILE_REHYPE` — the file is UNTRUSTED (a repository's
//     own text): `Markdown` sanitizes raw HTML, only an absolute http(s) link is a link
//     (`markdownFileLinkHref`; a repository-relative one prints as its text), relative images are
//     dropped.
//   • `MarkdownWholeFile` — the Code tab's view: the whole file, in the Changes tab's `.md-file`
//     panel (diff type for fenced code), without its `+` gutter, since nothing here changed. The
//     Code tab passes its own `renderLink`, which opens a link to another file on the branch in the
//     tab (`lib/repoCode.ts` `resolveRepoLink`) and falls back to `renderMarkdownFileLink`.

export const MARKDOWN_FILE_REHYPE: RehypePlugins = [rehypeDropRelativeImages];

/** Links in a repository's Markdown file. Module-level, so `Markdown`'s memo holds. */
export function renderMarkdownFileLink(href: string | undefined, children: ReactNode): ReactNode {
  const safe = markdownFileLinkHref(href);
  if (safe == null) return <span>{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

/**
 * The header switch between the rendered Markdown and the plain text. The visible word is the view
 * it switches TO; the accessible name is the action.
 */
export function MarkdownViewToggle({
  rendered,
  onToggle,
}: {
  rendered: boolean;
  onToggle: () => void;
}): JSX.Element {
  const label = rendered ? 'Show as plain text' : 'Show rendered';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      title={label}
      data-testid="markdown-view-toggle"
      className={cx(
        'hit inline-flex shrink-0 items-center gap-1 rounded-ui px-1.5 py-0.5 text-meta text-ui-mute hover:bg-ui-hover hover:text-ui-ink',
        FOCUS_RING,
      )}
    >
      {rendered ? <CodeIcon size={12} /> : <EyeIcon size={12} />}
      {rendered ? 'Plain text' : 'Rendered'}
    </button>
  );
}

/** One whole Markdown file, rendered (the repo Code tab). `renderLink` must be memoised. */
export function MarkdownWholeFile({
  lines,
  renderLink = renderMarkdownFileLink,
}: {
  lines: readonly string[];
  renderLink?: (href: string | undefined, children: ReactNode) => ReactNode;
}): JSX.Element {
  const text = useMemo(() => lines.join('\n'), [lines]);
  return (
    <div data-testid="markdown-rendered" className="md-file code-hl px-6 py-4">
      <Markdown rehypeExtra={MARKDOWN_FILE_REHYPE} renderLink={renderLink} wideTables>
        {text}
      </Markdown>
    </div>
  );
}
