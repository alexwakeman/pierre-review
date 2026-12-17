import { useMemo, useState } from 'react';
import { MAX_FILE_DIFF_HIGHLIGHT_LINES, highlightLines, languageForPath } from '../../lib/hljsLines.js';

// ONE WHOLE FILE AS NUMBERED LINES — the repo console's Code tab (RepoCodeView).
//
// The Changes tab's renderer (diff/FileDiffView) is built on hunks, review threads and comment
// boxes; a file that did not change is none of those, and drawing it as one all-added hunk would
// paint every line green and offer to comment on it. So this is the plain view, sharing what is
// shared on purpose: the ONE highlighter (`lib/hljsLines.ts`, whole file lexed in one pass, same
// line budget as a Changes-tab file), the same type scale, and the Changes tab's wrap setting.
//
// ⚠ ONLY highlight.js OUTPUT REACHES `dangerouslySetInnerHTML` (`highlightLines`); the plain path
// renders text through React.

/** Lines drawn before "Show all"; a 1 MB file can be 30,000 rows. */
export const CODE_LINES_INITIAL = 5_000;

export function CodeLines({
  path,
  lines,
  wrap,
}: {
  path: string;
  lines: readonly string[];
  wrap: boolean;
}): JSX.Element {
  // The parent keys this component on the file, so "Show all" starts over for each file.
  const [limit, setLimit] = useState(CODE_LINES_INITIAL);
  const html = useMemo(
    () => highlightLines([...lines], languageForPath(path), MAX_FILE_DIFF_HIGHLIGHT_LINES),
    [lines, path],
  );
  if (lines.length === 0) {
    return <p className="px-4 py-3 text-body text-ui-mute">This file is empty.</p>;
  }
  const shown = Math.min(limit, lines.length);
  const rows: JSX.Element[] = [];
  for (let i = 0; i < shown; i += 1) {
    const h = html?.[i] ?? null;
    rows.push(
      <tr key={i}>
        <td className="select-none border-r border-ui-line px-2 text-right align-top text-ui-faint">{i + 1}</td>
        <td className={`px-3 align-top ${wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre'}`}>
          {h != null ? <span className="code-hl" dangerouslySetInnerHTML={{ __html: h }} /> : lines[i] || ' '}
        </td>
      </tr>,
    );
  }
  return (
    <div className="overflow-x-auto" data-testid="code-lines">
      <table
        className={`border-collapse font-mono text-meta leading-[1.45] ${wrap ? 'w-full table-fixed' : 'w-max min-w-full'}`}
      >
        {wrap && (
          <colgroup>
            <col className="w-[4.5rem]" />
            <col />
          </colgroup>
        )}
        <tbody>{rows}</tbody>
      </table>
      {shown < lines.length && (
        <div className="border-t border-ui-line px-4 py-2 text-meta text-ui-mute">
          Showing {shown.toLocaleString()} of {lines.length.toLocaleString()} lines.{' '}
          <button type="button" className="hit text-ui-ink hover:underline" onClick={() => setLimit(lines.length)}>
            Show all
          </button>
        </div>
      )}
    </div>
  );
}
