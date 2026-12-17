import { useCallback, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RepoCodeFileResponse, RepoCodeTreeResponse } from '@pierre-review/shared';
import { ApiError } from '../../api/client.js';
import { useRepoCodeFile, useRepoCodeTree } from '../../hooks/useRepoCode.js';
import { useDiffWrap } from '../../hooks/useDiffWrap.js';
import { useMarkdownView } from '../../hooks/useMarkdownView.js';
import { isMarkdownPath } from '../../lib/markdownFile.js';
import { useResizablePane } from '../../hooks/useResizablePane.js';
import { buildFileTree } from '../../lib/diff.js';
import { buildRepoFileIndex, githubCodeUrl, matchFiles, resolveRepoLink, rootReadme, type RepoFileIndex } from '../../lib/repoCode.js';
import { safeExternalUrl } from '../../lib/ui.js';
import { useFilters } from '../../store/filters.js';
import { CodeLines } from '../code/CodeLines.js';
import { MarkdownViewToggle, MarkdownWholeFile, renderMarkdownFileLink } from '../code/MarkdownFile.js';
import { CopyButton } from '../CopyButton.js';
import { FileTree } from '../diff/FileTree.js';
import { DiffWrapToggle } from '../diff/FileDiffView.js';
import { ChevronIcon, ExternalLinkIcon } from '../Icons.js';
import { Button } from '../ui/index.js';

// THE REPO CONSOLE'S CODE TAB: the repo's default branch, file by file (docs/FRONTEND.md § The
// Code tab). The listing comes from Ensemble's own copy of the repository (GET
// /api/repos/:id/code/tree); a file is read on the reader's click (GET …/code/file), at the commit
// the listing named.
//
// The rail is the Changes tab's FileTree in `files` mode (folders start closed). A Markdown file
// renders by default, with the Changes tab's toggle and rules (code/MarkdownFile.tsx); the wrap
// switch in the top bar is the Changes tab's too (`useDiffWrap`). The open file is
// remembered per repo in the store (`repoCodePaths`). With nothing picked, the root README opens:
// that choice is DERIVED on every render and never written back. A picked path the branch does not
// have (a PR's Changes tab can send one, `openRepoCode.ts`) opens the README too, with a line
// saying so.
//
// A link in a rendered Markdown file to another file on the branch opens it here (`resolveRepoLink`:
// against the file's folder; a folder → its README, else the folder opened in the file list); a
// modified click still opens it on GitHub.
// "Back" returns along the links followed; any other pick clears that trail.
//
// "Go to file" above the rail filters by name (`matchFiles`): while it holds text, the rail is the
// list of matches instead of the tree. Arrow keys move, Enter opens, Escape clears.

const RAIL_W_KEY = 'pierre:codeRailWidth';
const DEFAULT_RAIL_W_PX = 260;
const MIN_RAIL_W_PX = 160;
const MAX_RAIL_W_PX = 720;
const MIN_CODE_W_PX = 320;

type ReadyListing = Extract<RepoCodeTreeResponse, { status: 'ready' }>;
function readyListing(d: RepoCodeTreeResponse | undefined): ReadyListing | null {
  return d != null && d.status === 'ready' ? d : null;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

function GithubLink({ href, children }: { href: string | undefined; children: string }): JSX.Element | null {
  if (href == null) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-ui-ink hover:underline text-link-phone touch:min-h-10"
    >
      {children} <ExternalLinkIcon size={11} className="inline-block align-[-0.1em]" />
    </a>
  );
}

function Notice({ children }: { children: React.ReactNode }): JSX.Element {
  return <div className="px-4 py-6 text-center text-body text-ui-mute">{children}</div>;
}

function refusalText(file: RepoCodeFileResponse): string {
  if (file.refused === 'too_large') {
    return `This file is too large to show here${file.bytes != null ? ` (${formatBytes(file.bytes)})` : ''}.`;
  }
  if (file.refused === 'binary') return 'This is a binary file.';
  return 'This file isn’t on the branch.';
}

function GoToFile({
  files,
  selected,
  onOpen,
  query,
  setQuery,
}: {
  files: readonly string[];
  selected: string | null;
  onOpen: (path: string) => void;
  query: string;
  setQuery: (q: string) => void;
}): JSX.Element {
  const listId = useId();
  const deferred = useDeferredValue(query);
  const { matches, total } = useMemo(() => matchFiles(files, deferred), [files, deferred]);
  const [active, setActive] = useState(0);
  const [activeFor, setActiveFor] = useState(deferred);
  // A new query starts at the best match (derived reset, no effect).
  if (activeFor !== deferred) {
    setActiveFor(deferred);
    setActive(0);
  }
  const open = query.trim() !== '';
  const at = Math.min(active, Math.max(matches.length - 1, 0));
  const optionId = (i: number): string => `${listId}-${i}`;
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape' && query !== '') {
      e.preventDefault();
      setQuery('');
    } else if (e.key === 'ArrowDown' && matches.length > 0) {
      e.preventDefault();
      setActive((at + 1) % matches.length);
    } else if (e.key === 'ArrowUp' && matches.length > 0) {
      e.preventDefault();
      setActive((at - 1 + matches.length) % matches.length);
    } else if (e.key === 'Enter' && matches[at] != null) {
      e.preventDefault();
      onOpen(matches[at]!);
    }
  };
  return (
    <>
      <div className="sticky top-0 z-10 border-b border-ui-line bg-ui-surface px-2 py-1.5">
        <input
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && matches.length > 0 ? optionId(at) : undefined}
          aria-autocomplete="list"
          aria-label="Go to file"
          placeholder="Go to file"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          className="w-full rounded-ui border border-ui-line bg-ui-bg px-2 py-1 text-body text-ui-ink placeholder:text-ui-faint focus-visible:border-ui-accent focus-visible:outline-none"
        />
      </div>
      {open && (
        <div data-testid="go-to-file-results">
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-meta text-ui-mute">No file matches.</p>
          ) : (
            <>
              {total > matches.length && (
                <p className="px-3 pt-2 text-meta text-ui-mute">
                  Showing {matches.length} of {total.toLocaleString()} matches.
                </p>
              )}
              <ul id={listId} role="listbox" aria-label="Matching files" className="py-1">
                {matches.map((p, i) => {
                  const slash = p.lastIndexOf('/');
                  return (
                    <li
                      key={p}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === at}
                      onClick={() => onOpen(p)}
                      onMouseMove={() => i !== at && setActive(i)}
                      title={p}
                      className={`cursor-pointer truncate px-3 py-1 font-mono text-meta ${
                        i === at ? 'bg-ui-hover' : ''
                      } text-ui-ink ${p === selected ? 'font-semibold' : ''}`}
                    >
                      {p.slice(slash + 1)}
                      {slash > 0 && <span className="ml-2 text-ui-mute">{p.slice(0, slash)}</span>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  );
}

function FilePane({
  repoId,
  sha,
  path,
  githubUrl,
  onReloadTree,
  index,
  onFollow,
  onFollowFolder,
  backTo,
  onBack,
}: {
  repoId: number;
  sha: string;
  path: string | null;
  githubUrl: string;
  onReloadTree: () => void;
  index: RepoFileIndex;
  /** Open a file a Markdown link named. */
  onFollow: (path: string) => void;
  /** Show a folder a Markdown link named, in the file list. */
  onFollowFolder: (path: string) => void;
  /** The file "Back" returns to, or null. */
  backTo: string | null;
  onBack: () => void;
}): JSX.Element {
  const file = useRepoCodeFile(repoId, sha, path);
  const [wrap] = useDiffWrap();
  // Memoised: `Markdown` re-parses the file when this changes.
  const renderLink = useCallback(
    (href: string | undefined, children: ReactNode): ReactNode => {
      const target = path == null ? null : resolveRepoLink(path, href, index);
      if (target == null) return renderMarkdownFileLink(href, children);
      const onGithub =
        target.kind === 'file'
          ? githubCodeUrl(githubUrl, sha, target.path)
          : `${githubUrl}/tree/${sha}/${target.path.split('/').map(encodeURIComponent).join('/')}`;
      return (
        <a
          href={safeExternalUrl(onGithub)}
          data-repo-path={target.path}
          title={target.kind === 'file' ? target.path : `${target.path}/`}
          onClick={(e) => {
            // A modified or middle click keeps the browser's own behaviour: GitHub, in a new tab.
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            if (target.kind === 'file') onFollow(target.path);
            else onFollowFolder(target.path);
          }}
        >
          {children}
        </a>
      );
    },
    [path, index, githubUrl, sha, onFollow, onFollowFolder],
  );
  // A Markdown file renders by default, like on the Changes tab, and the two tabs share the ONE
  // remembered choice. The toggle shows only once there is text to render.
  const [markdownView, setMarkdownView] = useMarkdownView();
  if (path == null) return <Notice>Pick a file.</Notice>;
  const markdownCapable = isMarkdownPath(path) && file.data?.lines != null && file.data.lines.length > 0;
  const showRendered = markdownCapable && markdownView === 'rendered';
  const href = safeExternalUrl(githubCodeUrl(githubUrl, sha, path));
  return (
    <div className="min-w-0 flex-1" data-testid="repo-code-file">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-ui-line bg-ui-raise px-4 py-1.5 text-meta">
        {backTo != null && (
          <button
            type="button"
            onClick={onBack}
            title={`Back to ${backTo}`}
            data-testid="repo-code-back"
            className="hit inline-flex shrink-0 items-center gap-1 text-ui-mute hover:text-ui-ink"
          >
            <ChevronIcon dir="left" />
            {backTo.slice(backTo.lastIndexOf('/') + 1)}
          </button>
        )}
        <span className="min-w-0 truncate font-mono text-ui-ink" title={path}>
          {path}
        </span>
        <CopyButton text={path} what="file path" title="Copy file path" />
        {markdownCapable && (
          <MarkdownViewToggle
            rendered={showRendered}
            onToggle={() => setMarkdownView(showRendered ? 'plain' : 'rendered')}
          />
        )}
        <span className="ml-auto">
          <GithubLink href={href}>GitHub</GithubLink>
        </span>
      </div>
      {file.isLoading ? (
        <Notice>Loading {path.split('/').at(-1)}…</Notice>
      ) : file.isError ? (
        file.error instanceof ApiError && file.error.status === 409 ? (
          <Notice>
            {file.error.message}{' '}
            <Button size="sm" variant="secondary" onClick={onReloadTree}>
              Reload
            </Button>
          </Notice>
        ) : (
          <Notice>
            {file.error instanceof Error ? file.error.message : 'Couldn’t read this file.'}{' '}
            <Button size="sm" variant="secondary" onClick={() => void file.refetch()}>
              Try again
            </Button>
          </Notice>
        )
      ) : file.data == null ? (
        <Notice>Loading…</Notice>
      ) : file.data.lines == null ? (
        <Notice>{refusalText(file.data)}</Notice>
      ) : showRendered ? (
        <MarkdownWholeFile lines={file.data.lines} renderLink={renderLink} />
      ) : (
        <CodeLines key={`${sha}:${path}`} path={path} lines={file.data.lines} wrap={wrap} />
      )}
    </div>
  );
}

export function RepoCodeView({ repoId, repoFullName }: { repoId: number; repoFullName: string }): JSX.Element {
  const tree = useRepoCodeTree(repoId);
  const picked = useFilters((s) => s.repoCodePaths[repoId] ?? null);
  const setPicked = useFilters((s) => s.setRepoCodePath);
  const ready = readyListing(tree.data);

  const nodes = useMemo(
    () => (ready == null ? [] : buildFileTree(ready.files.map((path) => ({ path, additions: 0, deletions: 0 })))),
    [ready],
  );
  const fileSet = useMemo(() => new Set(ready?.files ?? []), [ready]);
  // A picked file the branch does not have falls back to the README (derived), and says so.
  const pickedMissing = ready != null && picked != null && !fileSet.has(picked) && !ready.truncated;
  const selected = picked != null && fileSet.has(picked) ? picked : ready != null ? rootReadme(ready.files) : null;
  const [query, setQuery] = useState('');
  const index = useMemo(() => buildRepoFileIndex(ready?.files ?? []), [ready]);
  // The files left by following Markdown links, newest last ("Back"). Any other pick clears it.
  const [trail, setTrail] = useState<string[]>([]);
  const paneRef = useRef<HTMLDivElement>(null);
  const pick = useCallback((p: string) => {
    setTrail([]);
    setPicked(repoId, p);
  }, [repoId, setPicked]);
  // A link low in a long file: bring the new file's header into view.
  const showPaneTop = (): void => {
    const el = paneRef.current;
    if (el != null && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  };
  const follow = useCallback(
    (p: string) => {
      if (selected != null && selected !== p) setTrail((t) => [...t, selected]);
      setPicked(repoId, p);
      showPaneTop();
    },
    [selected, repoId, setPicked],
  );
  // A link to a folder with no README: open it in the file list (the tree, so Go to file clears).
  const [revealFolder, setRevealFolder] = useState<{ path: string; nonce: number } | null>(null);
  const followFolder = useCallback((p: string) => {
    setQuery('');
    setRevealFolder((r) => ({ path: p, nonce: (r?.nonce ?? 0) + 1 }));
  }, []);
  const back = (): void => {
    const prev = trail[trail.length - 1];
    if (prev == null) return;
    setTrail(trail.slice(0, -1));
    setPicked(repoId, prev);
    showPaneTop();
  };

  const rowRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (el == null) return;
    const measure = (): void => setRowW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // The row exists only once the listing is ready.
  }, [ready != null]);
  const { width: railW, paneRef: railRef, separatorProps } = useResizablePane({
    storageKey: RAIL_W_KEY,
    defaultWidth: DEFAULT_RAIL_W_PX,
    minWidth: MIN_RAIL_W_PX,
    maxWidth: rowW != null && rowW > 0 ? Math.min(MAX_RAIL_W_PX, rowW - MIN_CODE_W_PX) : MAX_RAIL_W_PX,
    label: 'Resize the file list',
  });

  const reload = (): void => void tree.refetch();

  if (tree.isLoading) return <Notice>Loading files…</Notice>;
  if (tree.isError || tree.data == null) {
    return (
      <Notice>
        {tree.error instanceof Error ? tree.error.message : 'Couldn’t list the files.'}{' '}
        <Button size="sm" variant="secondary" onClick={reload}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (tree.data.status === 'preparing') {
    return (
      <Notice>
        <span data-testid="repo-code-preparing">
          Copying {repoFullName} from GitHub. A large repository can take a few minutes.
        </span>
      </Notice>
    );
  }
  if (tree.data.status === 'failed') {
    return (
      <Notice>
        {tree.data.message}{' '}
        <Button size="sm" variant="secondary" onClick={reload}>
          Try again
        </Button>
      </Notice>
    );
  }
  const data = tree.data;
  if (data.files.length === 0) return <Notice>This branch has no files.</Notice>;

  return (
    <section aria-label={`${repoFullName} code`} className="rounded-ui border border-ui-line bg-ui-surface" data-testid="repo-code">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-ui-line px-4 py-1.5 text-meta text-ui-mute">
        <span className="text-ui-ink">
          {data.branch ?? 'Default branch'}{' '}
          <span className="font-mono text-ui-faint" title={data.sha}>
            {data.sha.slice(0, 7)}
          </span>
        </span>
        {data.source === 'local' && data.localPath != null && (
          <span title={data.localPath} data-testid="repo-code-source">
            From your clone
          </span>
        )}
        {data.truncated && (
          <span>
            Showing {data.files.length.toLocaleString()} of {data.total.toLocaleString()} files.
          </span>
        )}
        <span className="ml-auto flex items-center gap-3">
          <DiffWrapToggle />
          <GithubLink href={safeExternalUrl(githubCodeUrl(data.githubUrl, data.sha, null))}>Browse on GitHub</GithubLink>
        </span>
      </div>
      <div ref={rowRef} className="flex flex-col md:flex-row md:items-start">
        {/* The rail scrolls on its own and stays in view while a long file scrolls the page. */}
        <div className="flex shrink-0 md:sticky md:top-0 md:self-start">
          <div
            ref={railRef}
            className="max-h-[40vh] w-full overflow-y-auto border-b border-ui-line md:max-h-[calc(100dvh-8rem)] md:w-[var(--rail-w)] md:border-b-0 md:border-r"
            style={{ '--rail-w': `${railW}px` } as React.CSSProperties}
          >
            <GoToFile
              files={data.files}
              selected={selected}
              onOpen={pick}
              query={query}
              setQuery={setQuery}
            />
            {query.trim() === '' && (
              <FileTree
                nodes={nodes}
                selectedPath={selected}
                onSelectFile={pick}
                mode="files"
                revealFolder={revealFolder}
              />
            )}
          </div>
          <div
            {...separatorProps}
            className="hidden w-1.5 shrink-0 cursor-col-resize touch-none bg-ui-bg motion-safe:transition-colors hover:bg-ui-accent/40 focus-visible:bg-ui-accent focus-visible:outline-none md:block"
          />
        </div>
        <div ref={paneRef} className="min-w-0 flex-1">
          {pickedMissing && (
            <p className="border-b border-ui-line px-4 py-1.5 text-meta text-ui-mute" data-testid="repo-code-not-on-branch">
              <span className="font-mono text-ui-ink">{picked}</span> isn’t on {data.branch ?? 'the default branch'}
              {selected != null ? '. Showing the README.' : '.'}
            </p>
          )}
          <FilePane
            repoId={repoId}
            sha={data.sha}
            path={selected}
            githubUrl={data.githubUrl}
            onReloadTree={reload}
            index={index}
            onFollow={follow}
            onFollowFolder={followFolder}
            backTo={trail[trail.length - 1] ?? null}
            onBack={back}
          />
        </div>
      </div>
    </section>
  );
}
