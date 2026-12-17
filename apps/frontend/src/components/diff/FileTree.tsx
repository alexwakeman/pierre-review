import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { FileTreeNode } from '../../lib/diff.js';
import { isLockFile } from '../../lib/diff.js';
import { ThreadCountChips } from '../ThreadList/ThreadCountChips.js';
import { ChevronIcon } from '../Icons.js';
import { FileTypeIcon, FolderTypeIcon } from '../FileTypeIcons.js';
import { SELECTED_BORDER, SELECTED_FILL, STATUS_META, UNSELECTED_BORDER } from './status.js';

// The Changes tab's navigation rail: the PR's CHANGED FILES ONLY, arranged in their real
// project directory hierarchy so you can see where each file sits. Clicking a file reveals it
// in the diff panel (the caller turns that into a `DiffFocusTarget`).
//
// `mode="files"` is the SAME rail for a whole repository (the repo console's Code tab): every
// folder starts CLOSED (a repository has thousands of files; open folders would draw them all),
// and the rows carry no change counts or status glyph, because nothing changed.
//
// Styling is the house left-rail idiom (Activity/index.tsx): `border-l-2` rows with a sky
// selected state, `aria-pressed`, a disclosure chevron per directory, and a `dark:` twin on
// every colour.
// Indentation is an inline `paddingLeft` because Tailwind has no dynamic `pl-` class.

const INDENT_PX = 10;
const BASE_PAD_PX = 6;
// Breathing room above/below the revealed row so it never lands flush against the rail's edge.
const REVEAL_MARGIN_PX = 12;

/**
 * The nearest ancestor that actually scrolls. The rail is a `max-h-[70vh] overflow-y-auto`
 * box declared in ChangesTab, so this walks up to find it rather than assuming
 * `parentElement` — the tree renders a `note` above the rows and the wrapper is not ours.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p != null; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}


/**
 * Scroll `row` into view inside its RAIL (its scrolling parent), and only the rail. A row already on
 * screen stays put; one that is not rests a third of the way down. Shared by the file and the
 * folder reveal.
 */
function scrollRowIntoRail(row: HTMLElement): void {
  const box = scrollParent(row);
  if (box == null) return; // rail is short enough to show everything
  const r = row.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  // The target is the rail ∩ WINDOW, not the rail's own box. The rail is `sticky top-0
  // max-h-[70vh]` inside PrDetail's pane, which in a bottom-split layout is routinely
  // shorter than 70vh — so the rail's lower half can sit below the fold. Scrolling a row to
  // the middle of the BOX then leaves it perfectly "visible" by every measurement and still
  // off-screen for the user. Measured: rail 810→1661 in a 1215px window.
  const viewTop = Math.max(b.top, 0);
  const viewBottom = Math.min(b.bottom, window.innerHeight);
  const viewH = viewBottom - viewTop;
  if (viewH <= 0) return; // rail scrolled out of the pane entirely
  // Already on screen (the common case — the user clicked the row itself): leave the rail
  // exactly where it is. Scrolling a row that is already visible is pure jitter.
  if (r.top >= viewTop + REVEAL_MARGIN_PX && r.bottom <= viewBottom - REVEAL_MARGIN_PX) return;
  // Out of view means we ARRIVED here from somewhere else — a Claude Review finding, most
  // likely. Rest the row a third of the way down rather than nudging it just inside the
  // edge: minimal scrolling leaves the thing you navigated to flush against the boundary
  // with no surrounding context, which reads as "barely made it" rather than "here it is".
  box.scrollTop += r.top - viewTop - viewH * 0.3;
}

// `muted` = directory rows: every row shouting saturated green/red made the leaves — the
// click targets — compete with their own rollups. Grey keeps the subtree-size signal (kept
// tabular-nums) while restoring hierarchy; file rows keep the colour.
function Counts({
  additions,
  deletions,
  muted = false,
}: {
  additions: number;
  deletions: number;
  muted?: boolean;
}): JSX.Element {
  if (muted) {
    return (
      <span className="shrink-0 font-mono text-meta tabular-nums text-ui-faint">
        +{additions} −{deletions}
      </span>
    );
  }
  return (
    <span className="shrink-0 font-mono text-meta tabular-nums">
      <span className="text-ui-success">+{additions}</span>{' '}
      <span className="text-ui-danger">−{deletions}</span>
    </span>
  );
}

function TreeRow({
  node,
  depth,
  isOpen,
  files,
  onToggleDir,
  selectedPath,
  onSelectFile,
  selectedRef,
}: {
  node: FileTreeNode;
  depth: number;
  isOpen: (path: string) => boolean;
  /** A whole repository (`mode="files"`): no counts, no status glyph. */
  files: boolean;
  onToggleDir: (path: string) => void;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  // Attached to whichever file row is selected, so the rail can scroll it into view. Only one
  // row ever claims it — a path is unique in the tree.
  selectedRef: RefObject<HTMLButtonElement>;
}): JSX.Element {
  const pad = { paddingLeft: BASE_PAD_PX + depth * INDENT_PX };

  if (node.kind === 'dir') {
    const open = isOpen(node.path);
    return (
      <>
        <button
          type="button"
          onClick={() => onToggleDir(node.path)}
          aria-expanded={open}
          data-dir-path={node.path}
          style={pad}
          className="flex w-full items-center gap-1.5 rounded-ui border-l-2 border-transparent py-0.5 pr-2 text-left text-meta hover:bg-ui-hover touch:min-h-10"
          title={`${node.path} — ${node.fileCount} file${node.fileCount === 1 ? '' : 's'}`}
        >
          <span className="flex w-3 shrink-0 select-none justify-center text-ui-faint">
            <ChevronIcon dir={open ? 'down' : 'right'} />
          </span>
          <FolderTypeIcon open={open} />
          <span className="min-w-0 flex-1 truncate font-mono text-ui-mute">
            {node.name}/
          </span>
          {/* Trailing cluster pinned as ONE group: narrow widths are absorbed by name
              truncation, never by column drift. Dots even on a collapsed dir — a `▸` row
              with a red dot says an untouched thread hides inside it. */}
          {!files && (
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <ThreadCountChips counts={node.threadCounts} compact />
              <Counts additions={node.additions} deletions={node.deletions} muted />
            </span>
          )}
        </button>
        {open &&
          node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              isOpen={isOpen}
              files={files}
              onToggleDir={onToggleDir}
              selectedPath={selectedPath}
              onSelectFile={onSelectFile}
              selectedRef={selectedRef}
            />
          ))}
      </>
    );
  }

  const selected = selectedPath === node.path;
  const status = node.entry?.status;
  const meta = status ? STATUS_META[status] : null;
  // Lock files are dependency noise and ALWAYS start collapsed in the diff — dim them here so
  // the rail reads the same way (a click still reveals and expands them).
  const noise = isLockFile(node.path);

  return (
    <button
      type="button"
      ref={selected ? selectedRef : undefined}
      onClick={() => onSelectFile(node.path)}
      aria-pressed={selected}
      style={pad}
      className={`flex w-full items-center gap-1.5 rounded-ui border-l-2 py-0.5 pr-2 text-left text-meta touch:min-h-10 ${
        selected
          ? `${SELECTED_BORDER} ${SELECTED_FILL}`
          : `${UNSELECTED_BORDER} hover:bg-ui-hover`
      } ${noise && !selected ? 'opacity-60' : ''}`}
      title={
        node.entry?.previousPath
          ? `${node.entry.previousPath} → ${node.path}`
          : node.path
      }
    >
      {files ? (
        // Keeps the file icon under the folder icon of the row above (the chevron's slot).
        <span className="w-3 shrink-0" aria-hidden="true" />
      ) : (
        <span
          className={`w-3 shrink-0 select-none text-center font-mono font-bold ${
            meta ? meta.cls : 'text-ui-faint'
          }`}
          title={meta?.label}
        >
          {meta ? meta.icon : '·'}
        </span>
      )}
      <FileTypeIcon path={node.path} />
      <span className="min-w-0 flex-1 truncate font-mono">{node.name}</span>
      {!files && (
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <ThreadCountChips counts={node.threadCounts} compact />
          <Counts additions={node.additions} deletions={node.deletions} />
        </span>
      )}
    </button>
  );
}

export function FileTree({
  nodes,
  selectedPath,
  onSelectFile,
  note,
  revealNonce,
  railHeight,
  mode = 'changes',
  revealFolder = null,
}: {
  nodes: FileTreeNode[];
  // The file currently revealed in the diff panel (null = none).
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  // Bumped by the caller every time a reveal is REQUESTED, including a repeat of the path
  // already selected. Without it, re-clicking the same Claude Review finding after scrolling
  // the rail away would leave the row off-screen: `selectedPath` did not change, so nothing
  // would re-fire. Same reason `DiffFocusTarget` carries a nonce.
  revealNonce?: number;
  // The rail's measured max height. Included in the reveal's dependencies because the rail is
  // sized by an effect in the caller that necessarily runs AFTER this component's first
  // layout effect: the reveal would otherwise compute a scroll against the pre-measure
  // geometry and be left pointing at the wrong row the instant the rail resizes. Observed
  // exactly that — the row ended up 177px BELOW the resized box.
  railHeight?: number | null;
  // Rendered at the top of the rail — used for the "Showing 100 of N" truncation
  // disclosure, which belongs INSIDE the tree: a tree implies a completeness a scrolling
  // list does not.
  note?: JSX.Element | null;
  /** `changes` (a PR's changed files, folders open) or `files` (a whole repository, folders closed). */
  mode?: 'changes' | 'files';
  /**
   * Open a FOLDER and bring its row into view (the Code tab: a Markdown link to a folder with no
   * README). A new `nonce` asks again. The selected file stays selected.
   */
  revealFolder?: { path: string; nonce: number } | null;
}): JSX.Element {
  const files = mode === 'files';
  // Folders are open by default for a PR's changes, closed for a whole repository.
  const defaultOpen = !files;
  // Directory open/closed is EPHEMERAL local state, never the global store: a store slice is
  // unkeyed by PR, and directory paths collide across repos. `toggled` holds the folders the
  // reader set AWAY from the default, so one set serves both defaults.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set<string>());
  const isOpen = (path: string): boolean => toggled.has(path) !== defaultOpen;
  const toggleDir = (path: string): void => {
    setToggled((cur) => {
      const next = new Set(cur);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  // Every dir path in the tree (chain-collapsed rows carry the collapsed path), for the
  // rail header's collapse-all. Default-all-open is right for small trees; on a 60-file /
  // 12-dir PR orientation costs a scroll per dir without this. Same ephemeral `collapsed`
  // set — and the ancestor-reopen reveal (STEP 1 below) already makes a fully-collapsed
  // tree honour a deep link, so no new interaction with reveals.
  const dirPaths = useMemo(() => {
    const out: string[] = [];
    const walk = (ns: FileTreeNode[]): void => {
      for (const n of ns) {
        if (n.kind === 'dir') {
          out.push(n.path);
          walk(n.children);
        }
      }
    };
    walk(nodes);
    return out;
  }, [nodes]);
  const fileCount = useMemo(() => nodes.reduce((sum, n) => sum + n.fileCount, 0), [nodes]);
  const anyExpanded = dirPaths.some((p) => isOpen(p));

  const selectedRef = useRef<HTMLButtonElement>(null);

  // STEP 1 — a revealed file inside a closed directory has no row to scroll to at all. Re-open
  // its ancestors first. Prefix matching rather than walking the tree: chain collapsing means a
  // dir node's `path` may be `src/api/routes` in one row, so any dir path that is a proper path
  // prefix of the target is an ancestor of it.
  useEffect(() => {
    if (selectedPath == null) return;
    setToggled((cur) => {
      const closed = dirPaths.filter((d) => selectedPath.startsWith(`${d}/`) && cur.has(d) === defaultOpen);
      if (closed.length === 0) return cur; // identity preserved — no re-render
      const next = new Set(cur);
      for (const d of closed) {
        if (defaultOpen) next.delete(d);
        else next.add(d);
      }
      return next;
    });
  }, [selectedPath, revealNonce, dirPaths, defaultOpen]);

  // STEP 2 — scroll the row into view inside the RAIL, and only the rail. `scrollIntoView`
  // would also scroll every ancestor, including PrDetail's main scroll container, which
  // FileDiffView is concurrently driving to the same file — the two fight and the diff pane
  // lands in the wrong place. Adjusting `scrollTop` by hand touches nothing else.
  //
  // ⚠ ONLY FOR A REVEAL: a new `selectedPath`, a `revealNonce` bump or a rail resize marks one
  // PENDING; it is spent the first time the row exists. The effect still re-runs on `toggled`,
  // because STEP 1 may have to open the row's folders before there is a row to scroll to — but a
  // folder the READER opens or closes spends nothing, so it never moves the list. (It did: opening
  // a big folder above the selected file pushed that file out of view, and the old effect scrolled
  // the rail after it — the list jumped and the reader lost their place. e2e/repo-code.spec.ts.)
  const revealKey = `${selectedPath ?? ''}\u0000${revealNonce ?? ''}\u0000${railHeight ?? ''}`;
  const lastRevealKey = useRef<string | null>(null);
  const revealPending = useRef(false);
  useLayoutEffect(() => {
    if (lastRevealKey.current !== revealKey) {
      lastRevealKey.current = revealKey;
      revealPending.current = true;
    }
    if (!revealPending.current) return;
    const row = selectedRef.current;
    if (selectedPath == null) {
      revealPending.current = false;
      return;
    }
    if (row == null) return; // its folders are still closed: STEP 1 opens them, then this runs again
    revealPending.current = false;
    scrollRowIntoRail(row);
  }, [selectedPath, revealNonce, toggled, railHeight, revealKey]);

  // THE FOLDER REVEAL. The row that shows the folder: its own, or — chain collapsing — the shortest
  // row below it (`a/b/c` stands for `a/b` when `a/b` holds only `c`). Open it and its ancestors,
  // then scroll to it once it exists (pending, spent like the file reveal).
  const folderRow = useMemo(() => {
    if (revealFolder == null) return null;
    const f = revealFolder.path;
    if (dirPaths.includes(f)) return f;
    const below = dirPaths.filter((d) => d.startsWith(`${f}/`)).sort((a, b) => a.length - b.length);
    return below[0] ?? null;
  }, [revealFolder, dirPaths]);
  useEffect(() => {
    if (folderRow == null) return;
    setToggled((cur) => {
      const want = dirPaths.filter((d) => d === folderRow || folderRow.startsWith(`${d}/`));
      const closed = want.filter((d) => cur.has(d) === defaultOpen);
      if (closed.length === 0) return cur;
      const next = new Set(cur);
      for (const d of closed) {
        if (defaultOpen) next.delete(d);
        else next.add(d);
      }
      return next;
    });
  }, [folderRow, revealFolder?.nonce, dirPaths, defaultOpen]);
  const navRef = useRef<HTMLElement>(null);
  const folderPending = useRef<number | null>(null);
  const lastFolderNonce = useRef<number | null>(null);
  useLayoutEffect(() => {
    const nonce = revealFolder?.nonce ?? null;
    if (nonce !== lastFolderNonce.current) {
      lastFolderNonce.current = nonce;
      folderPending.current = nonce;
    }
    if (folderPending.current == null || folderRow == null) return;
    const row = navRef.current?.querySelector<HTMLElement>(`[data-dir-path="${CSS.escape(folderRow)}"]`);
    if (row == null || row.getAttribute('aria-expanded') !== 'true') return; // STEP above opens it first
    folderPending.current = null;
    scrollRowIntoRail(row);
    row.focus({ preventScroll: true });
  }, [revealFolder?.nonce, folderRow, toggled]);

  return (
    <nav ref={navRef} aria-label={files ? 'Files' : 'Changed files'} className="py-1">
      {/* Sticky within the rail (the overflow-y-auto box in ChangesTab IS the scroll
          container): Collapse-all exists for exactly the long trees whose rows would
          otherwise scroll it out of reach. Opaque bg matches the rail's. */}
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-ui-surface px-2 pb-0.5 pt-1 text-meta text-ui-faint">
        <span>
          {fileCount} file{fileCount === 1 ? '' : 's'}
        </span>
        {/* A whole repository offers only "Collapse all": opening every folder of a large one
            would draw every file at once. */}
        {dirPaths.length > 0 && (!files || anyExpanded) && (
          <button
            type="button"
            onClick={() =>
              // Open all = every folder away from a closed default, or none away from an open one.
              setToggled(anyExpanded === defaultOpen ? new Set(dirPaths) : new Set<string>())
            }
            className="hit ml-auto hover:text-ui-mute hover:underline"
          >
            {anyExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      {note}
      {nodes.map((node) => (
        <TreeRow
          key={node.path}
          node={node}
          depth={0}
          isOpen={isOpen}
          files={files}
          onToggleDir={toggleDir}
          selectedPath={selectedPath}
          onSelectFile={onSelectFile}
          selectedRef={selectedRef}
        />
      ))}
    </nav>
  );
}
