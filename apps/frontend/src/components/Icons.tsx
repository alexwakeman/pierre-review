import type { ReactNode } from 'react';

// Shared inline SVG icons (the app deliberately ships no icon library — every icon is a
// hand-written Feather/Lucide/octicon-style path). Keep these tiny and presentational.
//
// ── WHY THIS MODULE EXISTS AT THE SIZE IT DOES ───────────────────────────────────────────────
// The SPA used to draw most of its iconography with literal Unicode: 🤖 for a bot, ✨ for a
// generated panel, ✕ for close, ▾ for a disclosure, ⚠ for a warning. Three things are wrong
// with a glyph in a text node, and all three had shipped:
//
//  1. AN EMOJI PAINTS ITS OWN COLOUR. 🙂 stayed a yellow face on both themes, could not be
//     dimmed with the button around it, and ignored every hover and disabled state. The same
//     was true of 🤖, 💬, ✨, 🎉 and the rest. `currentColor` is the entire point of an icon.
//  2. A GLYPH IS A FONT LOOKUP, so its advance width, baseline and weight are whatever the
//     user's platform decided. ✕ and ✓ land on different baselines from each other; ▾ and ▸
//     have visibly different optical sizes; ⚠ and ✅ silently become full-colour EMOJI on
//     several platforms because of the variation-selector default.
//  3. IT CANNOT BE SIZED. Everything here takes `size` in px and inherits colour, so a 13px
//     inline mark and a 15px header mark are the same drawing.
//
// So: every RENDERED pictograph is an icon from this file. What deliberately stayed a character
// is documented at the bottom of this comment, because "finish the migration" is a plausible
// and wrong instinct.
//
// ── THE CONTRACT ─────────────────────────────────────────────────────────────────────────────
// Every icon: a 24×24 viewBox, `currentColor`, a `size` prop in px, an optional `className`,
// and an optional `title`. `title` is the a11y switch — ABSENT means the icon is decorative
// (`aria-hidden`, the label is the adjacent text); PRESENT makes it `role="img"` with a
// `<title>`, for the icon-only buttons that have no adjacent text. That single rule is why the
// shell below exists rather than 30 hand-copied `<svg>` openings that drift.
//
// ── WHAT IS DELIBERATELY *NOT* AN ICON ───────────────────────────────────────────────────────
//  • Glyphs inside `title=` / `aria-label=` STRINGS. An attribute value is text; an SVG cannot
//    live there. Those were reworded, not converted.
//  • Typographic arrows inside prose and chart labels ("open → 1st review"). That is a
//    sentence, not a control.
//  • The backend CLI's ● / · / ↩ (`apps/backend/src/status.ts`) — a terminal, not a browser.
//  • ⚠️ 🛠️ 🧹 💡 ✅ inside REGEXES and test fixtures (`sync/review-fingerprint.ts`,
//    `sync/bot-resolution-markers.ts`, the bot-theme classifiers). Those match emoji that
//    CodeRabbit and friends write into their own comment bodies. Changing them silently breaks
//    bot classification, and no test of ours would fail in an obvious way.
//  • The landing arcade's ← → key legend, which names physical keys.
//
// ── THE ONE OTHER ICON MODULE ────────────────────────────────────────────────────────────────
//  • `FileTypeIcons.tsx` (`FileTypeIcon`, `FolderTypeIcon`; resolver `lib/fileTypeIcon.ts`): the
//    Changes tab's file-type marks. They break the contract on purpose — FIXED BRAND FILLS, not
//    `currentColor` (a JS file is yellow on both themes), copied from Material Icon Theme (MIT,
//    licence in its header + THIRD_PARTY_NOTICES.md). Every other icon still lives HERE; do not
//    start a third home.
//
// ── TWO MARKS THAT MUST NEVER BE SWAPPED FOR EACH OTHER ──────────────────────────────────────
//  • `SparkleIcon` means A MODEL PRODUCED THIS, and somebody is paying for it. `WandIcon` is the
//    merge resolver's deterministic "take the obvious ones" — free, on every tier, no model in
//    the call path. Drawing them alike would make the free button look billable and the billable
//    one look free, which is a pricing claim rather than a style choice.
//  • `PartialCircleIcon` is pinned by its own comment to PERIOD-REPORT COVERAGE. A part-decided
//    file in the resolver says `1 of 3 decided` in words instead — the same collision
//    `BlastRadiusIcon`'s header records as the reason marks get purpose-built.

interface IconProps {
  size?: number;
  className?: string;
  title?: string;
}

/** ICON SCALE (2026-10-31): every icon is drawn 25% larger than the size its call site names, to
 *  match Claude Code desktop's icon weight (a 14 renders at 18px). Tiny marks under 10px (dots,
 *  inline glyphs) keep their exact size. Call sites keep their old numbers on purpose: the scale is
 *  ONE number here, not a sweep. */
export const ICON_SCALE = 1.25;
export function renderedIconSize(size: number | undefined): number | undefined {
  return size == null || size < 10 ? size : Math.round(size * ICON_SCALE);
}

/**
 * The one `<svg>` shell every icon draws into, so the a11y contract and the stroke defaults
 * live in exactly one place.
 *
 * `variant: 'solid'` swaps stroke for fill — used by the marks that read as a blob when a
 * ~2px stroke is applied to a ~4px shape (the GitHub mark, the dropdown carets, the dot).
 */
function IconShell({
  size,
  className,
  title,
  children,
  strokeWidth = 2,
  variant = 'stroke',
}: IconProps & {
  children: ReactNode;
  strokeWidth?: number;
  variant?: 'stroke' | 'solid';
}): JSX.Element {
  const solid = variant === 'solid';
  const px = renderedIconSize(size);
  return (
    <svg
      viewBox="0 0 24 24"
      width={px}
      height={px}
      fill={solid ? 'currentColor' : 'none'}
      stroke={solid ? 'none' : 'currentColor'}
      strokeWidth={solid ? undefined : strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={title == null ? true : undefined}
      role={title != null ? 'img' : undefined}
    >
      {title != null && <title>{title}</title>}
      {children}
    </svg>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Navigation & chrome
   ───────────────────────────────────────────────────────────────────────────────────────── */

// Magnifying glass — the app's universal "reveal / focus on the timeline" affordance:
// the PR-detail Focus link, the pr-focus tab chip, and the per-thread / per-comment
// "Show" links all use it (each opens an isolated PR-focus timeline). Also the plain
// "search" mark wherever a search box or a search result needs one.
export function MagnifierIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </IconShell>
  );
}

// Timeline — a small gantt of stacked bars, the "show this PR on the main timeline"
// affordance (centre + glow on the shared board, distinct from Focus Mode's isolated
// tab). Reads as a horizontal timeline of lanes.
export function TimelineIcon({ size = 15, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <line x1="4" y1="7" x2="14" y2="7" />
      <line x1="9" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="12" y2="17" />
    </IconShell>
  );
}

// GitHub mark (Octocat) — opens the entity on GitHub in a new tab. A filled glyph
// (not a stroke) so it reads as the familiar mark at small sizes.
export function OctocatIcon({ size = 15, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <path d="M12 .5C5.37.5 0 5.87 0 12.5c0 5.3 3.44 9.8 8.21 11.39.6.11.82-.26.82-.58 0-.29-.01-1.05-.02-2.06-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.21.09 1.85 1.24 1.85 1.24 1.07 1.84 2.81 1.31 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.3-5.47-1.34-5.47-5.95 0-1.31.47-2.39 1.24-3.23-.12-.3-.54-1.53.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.77.84 1.24 1.92 1.24 3.23 0 4.62-2.81 5.64-5.49 5.94.43.37.81 1.1.81 2.22 0 1.6-.01 2.9-.01 3.29 0 .32.22.7.83.58A12 12 0 0 0 24 12.5C24 5.87 18.63.5 12 .5z" />
    </IconShell>
  );
}

// "Open in its own tab" — a tabbed panel (window + tab strip), distinct from the
// ExternalLinkIcon's arrow (which means "open on GitHub"). Mirrors the app's PinnedTabsBar.
export function NewTabIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="8" y1="4" x2="8" y2="9" />
    </IconShell>
  );
}

// External-link (arrow out of a box) — "open this on github.com". Replaces the bare ↗.
export function ExternalLinkIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </IconShell>
  );
}

// Two chain links — "copy this PR's GitHub link" (CopyButton's icon on the PR header and the
// Open PRs cards). Distinct from CopyIcon (copy this TEXT) and ExternalLinkIcon (go there).
export function LinkIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </IconShell>
  );
}

type Dir = 'up' | 'down' | 'left' | 'right';

const CHEVRON: Record<Dir, string> = {
  up: '6 15 12 9 18 15',
  down: '6 9 12 15 18 9',
  left: '15 6 9 12 15 18',
  right: '9 6 15 12 9 18',
};

/**
 * Chevron — EXPAND / COLLAPSE and pagination. Replaces ▾ ▸ ⌃ ⌄ ◀ ▶ and the ← / → in
 * "← Prev" / "Next →".
 *
 * ⚠ Not the same control as {@link CaretIcon}. A chevron says "this section opens"; a caret
 * says "this button has a menu". They were the same character (▾) before, which is why the two
 * roles were indistinguishable. Pick by what the click does, not by which way it points.
 */
export function ChevronIcon({
  dir = 'down',
  size = 12,
  ...rest
}: IconProps & { dir?: Dir }): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.5} {...rest}>
      <polyline points={CHEVRON[dir]} />
    </IconShell>
  );
}

const CARET: Record<Dir, string> = {
  down: 'M5 8.5h14L12 17.5z',
  up: 'M5 15.5h14L12 6.5z',
  right: 'M8.5 5v14L17.5 12z',
  left: 'M15.5 5v14L6.5 12z',
};

/**
 * Caret — a SOLID triangle, for a control that opens a MENU (the Workspace selector, the user
 * menu, every FilterBar select panel) and for the ▲/▼ delta markers in metric tables, where a
 * filled triangle beside a number is the conventional reading.
 */
export function CaretIcon({
  dir = 'down',
  size = 10,
  ...rest
}: IconProps & { dir?: Dir }): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <path d={CARET[dir]} />
    </IconShell>
  );
}

const ARROW: Record<Dir, ReactNode> = {
  up: (
    <>
      <line x1="12" y1="20" x2="12" y2="5" />
      <polyline points="5.5 11.5 12 5 18.5 11.5" />
    </>
  ),
  down: (
    <>
      <line x1="12" y1="4" x2="12" y2="19" />
      <polyline points="5.5 12.5 12 19 18.5 12.5" />
    </>
  ),
  left: (
    <>
      <line x1="20" y1="12" x2="5" y2="12" />
      <polyline points="11.5 5.5 5 12 11.5 18.5" />
    </>
  ),
  right: (
    <>
      <line x1="4" y1="12" x2="19" y2="12" />
      <polyline points="12.5 5.5 19 12 12.5 18.5" />
    </>
  ),
};

/** A plain directional arrow — token in/out, over/under-call, "newer/older". */
export function ArrowIcon({
  dir = 'right',
  size = 12,
  ...rest
}: IconProps & { dir?: Dir }): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      {ARROW[dir]}
    </IconShell>
  );
}

/**
 * Fold — a diff's "expand hidden lines" arrow (GitHub's fold-up / fold-down): an arrow leaving a
 * dashed line, the dashed line being the hidden code. `down` reveals the lines just AFTER the code
 * above it; `up` reveals the lines just BEFORE the code below it. Not {@link ArrowIcon}: the dashed
 * line is what says "unfold code here" rather than "go that way".
 */
export function FoldIcon({
  dir = 'down',
  size = 14,
  ...rest
}: IconProps & { dir?: 'up' | 'down' }): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      {dir === 'down' ? (
        <>
          <line x1="3" y1="4" x2="21" y2="4" strokeDasharray="3 3" />
          <line x1="12" y1="9" x2="12" y2="21" />
          <polyline points="7 16 12 21 17 16" />
        </>
      ) : (
        <>
          <line x1="3" y1="20" x2="21" y2="20" strokeDasharray="3 3" />
          <line x1="12" y1="15" x2="12" y2="3" />
          <polyline points="7 8 12 3 17 8" />
        </>
      )}
    </IconShell>
  );
}

/** Unfold — reveal ALL of a diff's hidden lines at once (GitHub's unfold): two arrows leaving a
 *  dashed line in both directions. The companion of {@link FoldIcon}. */
export function UnfoldIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <line x1="3" y1="12" x2="21" y2="12" strokeDasharray="3 3" />
      <line x1="12" y1="8.5" x2="12" y2="3" />
      <polyline points="8.5 6.5 12 3 15.5 6.5" />
      <line x1="12" y1="15.5" x2="12" y2="21" />
      <polyline points="8.5 17.5 12 21 15.5 17.5" />
    </IconShell>
  );
}

/** Expand all — two chevrons pointing apart: open every branch of a collapsible tree (the Docs
 *  library's contents list). Not {@link UnfoldIcon}: there is no hidden code here, only folded
 *  rows. The companion of {@link CollapseAllIcon}. */
export function ExpandAllIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <polyline points="7 15 12 20 17 15" />
      <polyline points="7 9 12 4 17 9" />
    </IconShell>
  );
}

/** Collapse all — two chevrons pointing together: fold every branch of a collapsible tree back to
 *  its top level. The companion of {@link ExpandAllIcon}. */
export function CollapseAllIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <polyline points="7 20 12 15 17 20" />
      <polyline points="7 4 12 9 17 4" />
    </IconShell>
  );
}

/** Expand wide — arrows pointing apart sideways, from a bar: lay a design figure over the side panel
 *  (RailLayout.tsx `RailWideToggle`). The companion of {@link CollapseWideIcon}. */
export function ExpandWideIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <polyline points="6 9 3 12 6 15" />
      <line x1="3" y1="12" x2="9" y2="12" />
      <polyline points="18 9 21 12 18 15" />
      <line x1="15" y1="12" x2="21" y2="12" />
    </IconShell>
  );
}

/** Collapse wide — arrows pointing together sideways, at a bar: put the figure back in its column. */
export function CollapseWideIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <polyline points="6 9 9 12 6 15" />
      <line x1="2" y1="12" x2="9" y2="12" />
      <polyline points="18 9 15 12 18 15" />
      <line x1="15" y1="12" x2="22" y2="12" />
    </IconShell>
  );
}

// Add — a "+": a new participant or cell in a design diagram.
export function PlusIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </IconShell>
  );
}

// Close / dismiss / clear — every ✕ in the app, and the ✗ that marks a failed check.
export function CloseIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </IconShell>
  );
}

// Funnel — "this view is NARROWED". The isolation banners on the Feed and the attention board.
// (It replaces ☰, which drew a list and therefore said nothing about the narrowing.)
export function FilterIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M3.5 5h17l-6.6 7.7v5.8l-3.8 2.4v-8.2z" />
    </IconShell>
  );
}

// The Workspace mark — the app's ONE scope. A faceted diamond, kept close to the ◈ it replaces
// because that glyph is referred to by shape in the help text.
export function WorkspaceIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" />
      <path d="M12 8.4 15.6 12 12 15.6 8.4 12z" />
    </IconShell>
  );
}

// Cog — Settings.
export function GearIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  // Six square teeth on a round body, one hub: drawn to read at 16–18px, where the old
  // many-curved outline blurred into a ring.
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M10.26 5.22L10.67 2.29L13.33 2.29L13.74 5.22L17.00 7.10L19.74 5.99L21.07 8.30L18.74 10.12L18.74 13.88L21.07 15.70L19.74 18.01L17.00 16.90L13.74 18.78L13.33 21.71L10.67 21.71L10.26 18.78L7.00 16.90L4.26 18.01L2.93 15.70L5.26 13.88L5.26 10.12L2.93 8.30L4.26 5.99L7.00 7.10Z" />
      <circle cx="12" cy="12" r="3" />
    </IconShell>
  );
}

// Theme toggle.
export function SunIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.4v2.3M12 19.3v2.3M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M2.4 12h2.3M19.3 12h2.3M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7" />
    </IconShell>
  );
}

export function MoonIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M20.6 14.4A8.7 8.7 0 0 1 9.6 3.4a8.7 8.7 0 1 0 11 11z" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Status & verdicts
   ───────────────────────────────────────────────────────────────────────────────────────── */

// A bare tick — the transient "copied" confirmation, an approved review, a done step.
export function CheckIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.5} {...rest}>
      <polyline points="20 6 9 17 4 12" />
    </IconShell>
  );
}

// Tick in a circle — "this is settled": an approving review, a green check suite, and the
// all-clear empty states that used to end in 🎉.
export function CheckCircleIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <polyline points="8.2 12.2 10.9 14.9 15.9 9.4" />
    </IconShell>
  );
}

// Cross in a circle — a review that REQUESTS CHANGES (the counterpart of CheckCircleIcon's approval).
export function RequestChangesIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <line x1="9" y1="9" x2="15" y2="15" />
      <line x1="15" y1="9" x2="9" y2="15" />
    </IconShell>
  );
}

// A bare bang — "look at this" (the near-quota toast; it may bounce). No triangle: it sits in a
// round toast circle, where a triangle reads too small.
export function ExclaimIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <line x1="12" y1="4.5" x2="12" y2="14.5" />
      <circle cx="12" cy="19" r="1.3" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// Triangle + bang — a warning. Replaces ⚠, which renders as a FULL-COLOUR EMOJI on several
// platforms (the variation-selector default), making it the loudest thing on the screen.
export function WarningIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M10.7 3.9 2.4 18.6a1.5 1.5 0 0 0 1.3 2.2h16.6a1.5 1.5 0 0 0 1.3-2.2L13.3 3.9a1.5 1.5 0 0 0-2.6 0z" />
      <line x1="12" y1="9.5" x2="12" y2="14" />
      <circle cx="12" cy="17.3" r="1.05" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// A page laid out in blocks — an OVERVIEW (PR detail's first tab: status, reviews, summary). Not
// the circled i below, which is reserved for the ⓘ explanation button.
export function OverviewIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <line x1="3.5" y1="9" x2="20.5" y2="9" />
      <line x1="10" y1="9" x2="10" y2="20.5" />
      <line x1="13.4" y1="13" x2="17.2" y2="13" />
      <line x1="13.4" y1="16.4" x2="16" y2="16.4" />
    </IconShell>
  );
}

// A file with a plus over a minus — a DIFF: the lines a PR changes (PR detail's Changes tab).
export function DiffIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M14 3H6.5a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z" />
      <polyline points="14 3 14 8 19 8" />
      <line x1="12" y1="9.6" x2="12" y2="14.2" />
      <line x1="9.7" y1="11.9" x2="14.3" y2="11.9" />
      <line x1="9.7" y1="17.2" x2="14.3" y2="17.2" />
    </IconShell>
  );
}

// A page under a magnifying glass — REVIEW: reading the change closely (PR detail's Review tab). The page
// stops short of the lens so the two never cross; two text lines on the page, the lens at the lower right.
export function ReviewLensIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M10 20H6a1.5 1.5 0 0 1-1.5-1.5v-14A1.5 1.5 0 0 1 6 3h6.5l4 4v2.6" />
      <polyline points="12.5 3 12.5 7 16.5 7" />
      <line x1="7.6" y1="10.6" x2="11.2" y2="10.6" />
      <line x1="7.6" y1="14.2" x2="9.6" y2="14.2" />
      <circle cx="15.6" cy="15.4" r="3.6" />
      <line x1="18.2" y1="18" x2="21" y2="20.8" />
    </IconShell>
  );
}

// Circled i — an inline footnote/explanation marker.
export function InfoIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="11.2" x2="12" y2="16.6" />
      <circle cx="12" cy="7.7" r="1.05" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// A stopwatch — "waiting on a clock": auto-merge armed, a stalled PR, a time-to-first-review
// figure.
export function TimerIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="13.6" r="7.4" />
      <path d="M12 9.8v3.8l2.4 1.8" />
      <path d="M9.6 2.6h4.8" />
      <path d="M18.7 6.5 20.2 5" />
    </IconShell>
  );
}

// A route: two stops joined by a bending line — a ticket on one of This Sprint's CRITICAL PATHS
// (the ticket card's mark and the board key). Purpose-built: the sprint card used to say this with a
// thick vermilion border, which read as an alarm rather than a fact.
export function CriticalPathIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <circle cx="5" cy="18" r="2.4" />
      <circle cx="19" cy="6" r="2.4" />
      <path d="M7.4 18H14a3.5 3.5 0 0 0 0-7h-4a3.5 3.5 0 0 1 0-7h6.6" />
    </IconShell>
  );
}

// A hollow ring — the anomaly marker on the bot charts (a point that sits outside its own
// baseline). Deliberately just an outline: it annotates a datum, it is not a status.
export function RingIcon({ size = 10, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.4} {...rest}>
      <circle cx="12" cy="12" r="7.5" />
    </IconShell>
  );
}

// A quarter-filled circle — PARTIAL COVERAGE. The period reports' marker for a window that was
// only partly tracked, so a comparison across it mixes memberships.
export function PartialCircleIcon({ size = 11, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 3.6A8.4 8.4 0 0 1 20.4 12H12z" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// The sprint graph's CENTRE MARKS, one per ticket status, so status is a shape as well as a colour:
// an empty circle (not started), a half-filled one (in progress), EyeIcon (in review), CheckIcon
// (complete), QuestionIcon (unknown). Purpose-built rather than reused: RingIcon is the bot charts'
// anomaly marker ("not a status"), and PartialCircleIcon's quarter is pinned to period-report coverage.
export function StageNotStartedIcon({ size = 11, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.4} {...rest}>
      <circle cx="12" cy="12" r="7.5" />
    </IconShell>
  );
}

export function StageInProgressIcon({ size = 11, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.4} {...rest}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 4.5A7.5 7.5 0 0 1 12 19.5z" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// BLAST RADIUS — a centre with concentric rings around it, one MORE ring per level (a dot, a
// dot in a ring, a dot in two rings). Literally a radius, which
// is why it is a purpose-built mark rather than a reuse: every candidate already in this file
// carries a meaning that would collide. `RingIcon`/`PartialCircleIcon`/`DotIcon` would read as a
// fill ramp (and `PartialCircleIcon` already means "partial coverage" on the period reports), and
// `WarningIcon` is the large-PR flag's mark sitting inches away on the same row — two amber
// warnings saying different things is how a reader learns to ignore both.
//
// ⚠ THE RINGS ARE THE MAGNITUDE, so the three levels must stay visually ORDERED (1 → 2 → 3). The
// COLOUR carries the same information a second time on purpose: colour alone fails for a reader
// who cannot distinguish it, and shape alone is easy to miss at 11px.
export function BlastRadiusIcon({
  rings = 1,
  size = 12,
  ...rest
}: IconProps & { rings?: 1 | 2 | 3 }): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
      {rings >= 2 && <circle cx="12" cy="12" r="6.4" opacity="0.75" />}
      {rings >= 3 && <circle cx="12" cy="12" r="10.1" opacity="0.5" />}
    </IconShell>
  );
}

// A small hollow triangle — THIN SAMPLE. "The figure is real but rests on few items."
export function ThinSampleIcon({ size = 10, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <path d="M12 5.5 19.6 18.6H4.4z" />
    </IconShell>
  );
}

// Scales — a comparison of two populations against each other (the severity-agreement matrix,
// the bot-vs-ours panels).
export function ScalesIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <line x1="12" y1="4.2" x2="12" y2="20.4" />
      <line x1="7.4" y1="20.4" x2="16.6" y2="20.4" />
      <line x1="4" y1="7.4" x2="20" y2="7.4" />
      <path d="M7 7.6 4.2 13.6h5.6z" />
      <path d="M17 7.6 14.2 13.6h5.6z" />
    </IconShell>
  );
}

// Coin — money. The mark on the Benchmark tab's cost block, where the figures are a price somebody
// actually pays rather than another rate.
//
// ⚠ A DRAWN COIN, NOT A "$" CHARACTER. The currency symbol belongs in the FIGURE ("US$412.00"),
// where it is part of the number's meaning and must be read; a glyph doing duty as a section mark
// would be a font lookup with a platform-dependent width and baseline, sitting next to text that
// already contains the real symbol. This is the rule at the top of this file, in the one place
// where the tempting shortcut is a plain ASCII character rather than an emoji.
export function CoinIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.7} {...rest}>
      <circle cx="12" cy="12" r="9" />
      {/* ⚠ THE "S" FILLS THE COIN ON PURPOSE. A timid one leaves a dot-and-bar silhouette that is
          indistinguishable from `InfoIcon` at 12-13px — and `InfoIcon` is the mark on every other
          note in this panel, so the two would sit inches apart meaning different things. Checked at
          the size it actually ships at. */}
      <path d="M15 9.2c-.55-.95-1.7-1.5-3-1.5-1.75 0-3 .95-3 2.2 0 2.85 6 1.55 6 4.4 0 1.25-1.25 2.2-3 2.2-1.3 0-2.45-.55-3-1.5" />
      <line x1="12" y1="5.6" x2="12" y2="18.4" />
    </IconShell>
  );
}

// A filled dot — a status bullet where a CSS circle would not inherit the icon's sizing rules.
export function DotIcon({ size = 8, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <circle cx="12" cy="12" r="6" />
    </IconShell>
  );
}

// THE REVIEW QUEUE'S GROUP MARKS (lib/reviewQueue.ts; drawn by `ui/ReviewQueue.tsx` `QueueGroupMark`),
// so a group is a SHAPE as well as a colour: a filled diamond (Blocker), a filled triangle (To fix),
// a ring (Question), a short bar (Minor) and CheckIcon (Done). Purpose-built: RingIcon is the bot
// charts' anomaly marker and the Stage* marks are pinned to the sprint graph.
export function BlockerMarkIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <path d="M12 3.5 20.5 12 12 20.5 3.5 12z" />
    </IconShell>
  );
}

export function ToFixMarkIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <path d="M12 3.5 21.5 20h-19z" />
    </IconShell>
  );
}

export function QuestionMarkIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={3} {...rest}>
      <circle cx="12" cy="12" r="7.5" />
    </IconShell>
  );
}

// Minor: a short, thick level bar — quiet next to the filled shapes, and unlike the ring.
export function MinorMarkIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <rect x="4" y="9.5" width="16" height="5" rx="2.5" />
    </IconShell>
  );
}

// SonarCloud and CI (a tool's finding, not a reviewer's): a filled rounded square.
export function ChecksMarkIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <rect x="5" y="5" width="14" height="14" rx="2.5" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Git objects
   ───────────────────────────────────────────────────────────────────────────────────────── */

// Octicon git-pull-request — a PR, wherever one needs a mark of its own.
export function PullRequestIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="6.5" cy="6" r="2.4" />
      <circle cx="6.5" cy="18" r="2.4" />
      <line x1="6.5" y1="8.4" x2="6.5" y2="15.6" />
      <circle cx="17.5" cy="18" r="2.4" />
      <path d="M17.5 15.6V8.5A2.5 2.5 0 0 0 15 6h-3.5" />
      <polyline points="14 3.5 11.5 6 14 8.5" />
    </IconShell>
  );
}

// Octicon git-merge — the Merge control.
export function MergeIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="7" cy="6" r="2.4" />
      <circle cx="7" cy="18" r="2.4" />
      <circle cx="17" cy="11.5" r="2.4" />
      <line x1="7" y1="8.4" x2="7" y2="15.6" />
      <path d="M14.6 11.5H12A5 5 0 0 1 7 6.5" />
    </IconShell>
  );
}

// Octicon git-pull-request-closed — a PR closed without merging (PR detail → Activity).
export function PullRequestClosedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="6.5" cy="6" r="2.4" />
      <circle cx="6.5" cy="18" r="2.4" />
      <line x1="6.5" y1="8.4" x2="6.5" y2="15.6" />
      <circle cx="17.5" cy="18" r="2.4" />
      <line x1="17.5" y1="10.5" x2="17.5" y2="15.6" />
      <line x1="15.2" y1="3.6" x2="19.8" y2="8.2" />
      <line x1="19.8" y1="3.6" x2="15.2" y2="8.2" />
    </IconShell>
  );
}

// A pulse line (Lucide activity) — a PR's history of events: the PR detail Activity tab.
export function ActivityIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M22 12h-4l-3 8.5L9 3.5 6 12H2" />
    </IconShell>
  );
}

// Octicon git-commit — a commit, and the Feed's "Commits" lens.
export function CommitIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="3.4" />
      <line x1="2.6" y1="12" x2="8.6" y2="12" />
      <line x1="15.4" y1="12" x2="21.4" y2="12" />
    </IconShell>
  );
}

// Two chasing arrows (Lucide refresh-cw) — "re-read this from GitHub now", and every
// "Regenerate" affordance. Spun via className while a refresh is in flight.
export function RefreshIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </IconShell>
  );
}

// A counter-clockwise arrow (Lucide rotate-ccw) — "put this back": the PR-detail Reopen
// control. NOT RefreshIcon, whose two chasing arrows mean "re-read this from GitHub" and which
// sits a few pixels away in the same pane header.
export function ReopenIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   People, bots & conversation
   ───────────────────────────────────────────────────────────────────────────────────────── */

// A robot's head — automation. THE most-repeated emoji in the app before this module
// (31 rendered sites), and the one whose fixed colour was most visible: a bot chip could never
// be dimmed, hovered or themed.
export function BotIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <rect x="3.6" y="8" width="16.8" height="12.4" rx="3" />
      <path d="M12 8V5.2" />
      <circle cx="12" cy="3.6" r="1.5" />
      <circle cx="8.8" cy="13.4" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="13.4" r="1.3" fill="currentColor" stroke="none" />
      <path d="M9.6 17.2h4.8" />
    </IconShell>
  );
}

// A shield — a KNOWN SECURITY ADVISORY (the Pending board's Dependencies tab: a fix PR's sentence
// and each live alert row). Not the maintainer mark beside a user name, which is its own drawing.
export function ShieldIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M12 3.2 19 5.8v5.6c0 4.4-3 7.9-7 9.4-4-1.5-7-5-7-9.4V5.8Z" />
    </IconShell>
  );
}

// A cylinder — where data is KEPT (the data-flow diagram's Write steps, components/FlowDiagram.tsx).
export function DatabaseIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <ellipse cx="12" cy="5.5" rx="7" ry="2.6" />
      <path d="M5 5.5v13c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-13" />
      <path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" />
    </IconShell>
  );
}

// Head and shoulders — one person.
export function PersonIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.8 20.4a7.2 7.2 0 0 1 14.4 0" />
    </IconShell>
  );
}

// Two overlapping figures — a group of people (the members picker).
export function PeopleIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <circle cx="9.4" cy="8.4" r="3.3" />
      <path d="M3.2 20.2a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16.4 5.5a3.3 3.3 0 0 1 0 5.8" />
      <path d="M17.4 14.3a6.2 6.2 0 0 1 3.4 5.9" />
    </IconShell>
  );
}

// A speech bubble — a comment.
export function CommentIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M21 15a2 2 0 0 1-2 2H7.5L3 21V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </IconShell>
  );
}

// A speech bubble with content — a review THREAD (a conversation, not a single remark).
export function ThreadsIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M21 15a2 2 0 0 1-2 2H7.5L3 21V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="7.2" y1="8.2" x2="16.8" y2="8.2" />
      <line x1="7.2" y1="12" x2="13" y2="12" />
    </IconShell>
  );
}

// A speech bubble with a tick — RESOLVING a conversation. Replaces the 🧹 on "Resolve bot
// threads" and on the likely-addressed counts: the action is closing threads, not tidying, and
// a broom at 13px reads as noise.
export function ResolveIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M21 14.6a2 2 0 0 1-2 2H7.6L3.4 20.6V5.4a2 2 0 0 1 2-2h13.6a2 2 0 0 1 2 2z" />
      <polyline points="8.4 9.8 10.8 12.2 15.6 7.4" />
    </IconShell>
  );
}

// A document with a tick — a submitted REVIEW (as opposed to a loose comment).
export function ReviewIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <path d="M6.5 3h7.2L19 8.3V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <polyline points="13.4 3.2 13.4 8.4 18.8 8.4" />
      <polyline points="8.6 14.6 10.6 16.6 14.8 12.2" />
    </IconShell>
  );
}

// An open eye — "what this looks like" / a watched summary.
export function EyeIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M2.4 12S6 5.6 12 5.6 21.6 12 21.6 12 18 18.4 12 18.4 2.4 12 2.4 12z" />
      <circle cx="12" cy="12" r="3" />
    </IconShell>
  );
}

// Angle brackets — "the source text" (a Markdown file's plain-text view, beside EyeIcon's rendered).
export function CodeIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <polyline points="8.5 7 3.5 12 8.5 17" />
      <polyline points="15.5 7 20.5 12 15.5 17" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Generated content, data & pinning
   ───────────────────────────────────────────────────────────────────────────────────────── */

// Two stars — GENERATED BY A MODEL. The one mark that must be unmistakable, because it is the
// app's only signal that a panel's prose came from an LLM rather than from a query. Pair it
// with the `--ai-*` tokens (`text-ai-signal`), never with a neutral grey.
export function SparkleIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.7} {...rest}>
      <path d="M10.6 3.2 12.3 8.3 17.4 10 12.3 11.7 10.6 16.8 8.9 11.7 3.8 10 8.9 8.3z" />
      <path d="M17.8 14.2 18.7 16.7 21.2 17.6 18.7 18.5 17.8 21 16.9 18.5 14.4 17.6 16.9 16.7z" />
    </IconShell>
  );
}

// A TEAMMATE'S LIMN IS REVIEWING THIS COMMIT RIGHT NOW: the AI sparkle, pulsing, in the AI signal
// colour. Shown ONLY beside a live "is reviewing" / "Being reviewed by" claim — never on "reviewed".
// Holds still under prefers-reduced-motion.
export function ReviewingNowIcon({ size = 13, className, ...rest }: IconProps): JSX.Element {
  return (
    <SparkleIcon
      size={size}
      aria-hidden
      className={`shrink-0 text-ai-signal motion-safe:animate-pulse${className ? ` ${className}` : ''}`}
      {...rest}
    />
  );
}

// A spanner (an open-ended wrench) — A MODEL WRITES CODE: AI Fix (PR detail's AI Fix tab, the AI Fix
// toast) and Implement story (the sprint card's Implement button, the build tab, the palette). One
// mark for both; the hammer that once marked Implement story is gone. Never the merge resolver's wand. Drawn level (round-ended handle, open jaw on the right) and turned 45° so the jaw
// sits top-right; the jaw's gap is wide enough to stay open at 12px.
export function WrenchIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path
        transform="rotate(-45 12 12)"
        d="M11.77 10.3H1.2a1.7 1.7 0 0 0 0 3.4h10.57A5.5 5.5 0 0 0 22 14.3H16.3V9.7H22A5.5 5.5 0 0 0 11.77 10.3z"
      />
    </IconShell>
  );
}

// A rocket — "Build end to end" (StoryBuild/StoryBuildEntry.tsx): the one-press start that runs a build
// all the way to an open pull request and an updated ticket. Its own mark beside Implement's wrench.
export function RocketIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <path d="M12 2.5c3.5 2 5.5 5.6 5.5 9.5v4.5h-11V12c0-3.9 2-7.5 5.5-9.5z" />
      <circle cx="12" cy="10" r="1.8" />
      <path d="M6.5 13.5 4 16v3l2.5-1.5M17.5 13.5 20 16v3l-2.5-1.5M10 16.5v3.5M14 16.5v3.5" />
    </IconShell>
  );
}

// A hammer — the BUILDS TOAST (StoryBuild/StoryBuildsToast.tsx): Implement / Fill gaps builds at work or
// waiting for the reader. Its own mark, so it never reads as the AI Fix toast's wrench.
export function HammerIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M14.5 6.5 4 17a1.8 1.8 0 0 0 2.5 2.5L17 9" />
      <path d="M12.5 4.5 15 2l7 7-2.5 2.5-2-2-2.5 2.5-3.5-3.5 2.5-2.5z" />
    </IconShell>
  );
}

// A dashed box with a plus — "Fill gaps": build only what a started story's check found missing (the
// sprint card's Fill gaps button, the build tab).
export function FillGapsIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      <line x1="12" y1="8.5" x2="12" y2="15.5" />
      <line x1="8.5" y1="12" x2="15.5" y2="12" />
    </IconShell>
  );
}

// Bars — charts / analytics.
export function ChartIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.1} {...rest}>
      <line x1="6" y1="20" x2="6" y2="13.5" />
      <line x1="12" y1="20" x2="12" y2="4.5" />
      <line x1="18" y1="20" x2="18" y2="9.5" />
    </IconShell>
  );
}

// A drawing pin — pinning a prompt or a panel.
export function PinIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M9.4 3h5.2l-.9 5.6 3.7 3v1.8H6.6v-1.8l3.7-3z" />
      <line x1="12" y1="13.4" x2="12" y2="21" />
    </IconShell>
  );
}

// A star — "on my plate": the Feed's My Turn lens, and a repo's stargazer count.
export function StarIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <path d="M12 3.4 14.7 8.9l6 .9-4.35 4.24 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.8l6-.9z" />
    </IconShell>
  );
}

// Smiley — the "add a reaction" affordance, deliberately shaped like GitHub's own octicon so
// the control reads as the same thing it is on github.com. Simplified to outline + two dots +
// a curve rather than tracing the octicon path, which keeps it legible at 13px.
//
// It was the FIRST glyph converted, and its reasoning generalised into this whole module: the
// emoji it replaced (🙂) painted its own fixed colour, so it stayed a yellow face on both themes
// and could not be dimmed with the rest of the button. Inheriting the colour is what makes the
// light/dark and hover states work at all. The eyes are filled — an r≈1 circle stroked at
// width 2 is a blob.
export function SmileyIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="12" cy="12" r="9" />
      {/* Quadratic, not an elliptical arc: the sweep-flag of `a4.5 4.5 0 0 0 8 0` is easy to
          get backwards and yields a frown with no error anywhere. */}
      <path d="M8 14 Q12 17.4 16 14" />
      <circle cx="9" cy="9.8" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15" cy="9.8" r="1.15" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// Feed — stacked dot-and-line rows, the "show this PR in the Activity feed (isolated to it)"
// affordance in the PR-detail header.
export function FeedIcon({ size = 15, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="5" cy="6" r="1" />
      <line x1="9" y1="6" x2="20" y2="6" />
      <circle cx="5" cy="12" r="1" />
      <line x1="9" y1="12" x2="20" y2="12" />
      <circle cx="5" cy="18" r="1" />
      <line x1="9" y1="18" x2="20" y2="18" />
    </IconShell>
  );
}

// Two overlapping sheets — the universal "copy to clipboard" affordance.
export function CopyIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </IconShell>
  );
}

// Six dots in two columns — a DRAG GRIP. It replaced a braille glyph (⠿), which is the worst
// case of the font-lookup problem: the AI-Fix comment picker reasons about that handle as a
// "~11×12px" box when deciding its 4px drag threshold, and a braille cell's actual advance width
// is whatever the platform's fallback font says. An explicit `size` makes that box real.
export function GripIcon({ size = 11, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <circle cx="9" cy="6" r="1.7" />
      <circle cx="15" cy="6" r="1.7" />
      <circle cx="9" cy="12" r="1.7" />
      <circle cx="15" cy="12" r="1.7" />
      <circle cx="9" cy="18" r="1.7" />
      <circle cx="15" cy="18" r="1.7" />
    </IconShell>
  );
}

// Three dots on one line — lines left out. The Changes tab's gap marker between two hunks
// ("26 unchanged lines"); it replaced the raw `@@ -a,b +c,d @@` header. Not `GripIcon`: that is a
// drag handle, and a reader would try to drag this.
export function EllipsisIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} variant="solid" {...rest}>
      <circle cx="5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="19" cy="12" r="1.9" />
    </IconShell>
  );
}

// A bare rule — a NEUTRAL check outcome ("it ran, it decided nothing").
export function MinusIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2.2} {...rest}>
      <line x1="6" y1="12" x2="18" y2="12" />
    </IconShell>
  );
}

// A struck-through circle — a SKIPPED check. Deliberately not an X: skipped is "never ran",
// which is a different fact from failed, and the two sit in the same column.
export function SkipIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="8.6" />
      <line x1="6.4" y1="6.4" x2="17.6" y2="17.6" />
    </IconShell>
  );
}

// A circled query — an UNKNOWN check state. It is a real answer ("GitHub told us nothing"),
// which is why it gets a mark of its own rather than being drawn as a failure.
export function QuestionIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M9.4 9.6a2.7 2.7 0 1 1 3.5 2.6c-.75.28-1.1.85-1.1 1.6v.5" />
      <circle cx="11.8" cy="17" r="1" fill="currentColor" stroke="none" />
    </IconShell>
  );
}

// A pencil — edit in place (renaming a Workspace, editing a saved prompt).
export function PencilIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M16.4 3.6a2.3 2.3 0 0 1 3.3 3.3L8.2 18.4l-4.3 1 1-4.3z" />
      <line x1="14.6" y1="5.4" x2="17.9" y2="8.7" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Merge resolution
   ───────────────────────────────────────────────────────────────────────────────────────── */

// Two branch lines meeting head-on with a bar across the join — a merge conflict: two edits
// arriving at the same lines from opposite directions, with nothing deciding between them.
//
// ⚠ NOT `MergeIcon`, and not a warning triangle. `MergeIcon` draws a merge that WORKED and is on
// every merge button in the app; a ⚠ is the generic "something is wrong" mark this row already
// carries one of. This is the specific state, so it gets the specific mark.
export function ConflictIcon({ size = 12, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M6 3.4v5.2c0 1.7 1.4 3.1 3.1 3.1h1.5" />
      <path d="M18 20.6v-5.2c0-1.7-1.4-3.1-3.1-3.1h-1.5" />
      <circle cx="6" cy="3.4" r="1.9" />
      <circle cx="18" cy="20.6" r="1.9" />
      <line x1="9.4" y1="15.2" x2="14.6" y2="8.8" />
    </IconShell>
  );
}

// ── THE RESOLVER'S ACTION MARKS ──────────────────────────────────────────────────────────────
//
// ⚠ THE TWO "TAKE BOTH" ORDERINGS ARE ONE MARK PLUS A SWAP, NOT TWO MARKS. The obvious drawing
// is two arrows that differ only in which side's arrow is drawn first — and at 14px those two
// pictures are the same picture. "The `title` carries the real distinction" is hover-only and
// unavailable to touch, which is reasons 2 and 3 in this file's header. So `AcceptBothIcon`
// says "take both" and `SwapOrderIcon` sits beside it naming the CURRENT order in words.
//
// ⚠ `WandIcon` IS NOT `SparkleIcon`, and the two must never be swapped for each other. A sparkle
// means a model produced this and somebody is paying for it; the wand is deterministic, free, and
// available on every tier. Drawing them alike would make the free button look billable and the
// billable one look free.

// A rod with a hilt band and two ticks at the tip. Deliberately asymmetric — a symmetric
// four-point burst IS `SparkleIcon`, which means something else (see above).
export function WandIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <line x1="4.2" y1="19.8" x2="14.6" y2="9.4" />
      <line x1="11.2" y1="8.4" x2="15.6" y2="12.8" />
      <path d="M17.2 4.4v3.2" />
      <path d="M20.6 8.6h-3.2" />
      <path d="M18.6 6.2 16.2 8.6" />
    </IconShell>
  );
}

// An arrow crossing INTO the result from the left pane — "bring your version across".
export function AcceptLeftIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <line x1="3.4" y1="4.4" x2="3.4" y2="19.6" />
      <line x1="6.6" y1="12" x2="19.6" y2="12" />
      <path d="m14.8 7.2 4.8 4.8-4.8 4.8" />
    </IconShell>
  );
}

// The mirror: an arrow crossing into the result from the base branch's pane.
export function AcceptRightIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <line x1="20.6" y1="4.4" x2="20.6" y2="19.6" />
      <line x1="17.4" y1="12" x2="4.4" y2="12" />
      <path d="m9.2 7.2-4.8 4.8 4.8 4.8" />
    </IconShell>
  );
}

// Both sides arriving at the same result. Which one lands FIRST is `SwapOrderIcon`'s job.
export function AcceptBothIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <line x1="3.6" y1="7.4" x2="14.6" y2="7.4" />
      <path d="m11.2 4 3.4 3.4-3.4 3.4" />
      <line x1="20.4" y1="16.6" x2="9.4" y2="16.6" />
      <path d="m12.8 13.2-3.4 3.4 3.4 3.4" />
    </IconShell>
  );
}

// Two arrows trading places, one up and one down — the ordering control beside "take both". Upright
// on purpose: `AcceptBothIcon` beside it is two SIDEWAYS arrows, and the two must not read alike.
export function SwapOrderIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M7.5 20V4.5M3.75 8.25 7.5 4.5l3.75 3.75" />
      <path d="M16.5 4v15.5M12.75 15.75l3.75 3.75 3.75-3.75" />
    </IconShell>
  );
}

// A barred circle: this change is not going in, and that is a DECISION rather than an omission.
// Not `CloseIcon` — closing dismisses something; this records an answer.
export function IgnoreHunkIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="8.4" />
      <line x1="6.4" y1="17.6" x2="17.6" y2="6.4" />
    </IconShell>
  );
}

// An arrow turning back on itself. `ReopenIcon` already draws a full loop and means "this pull
// request lives again"; this one is a single step backwards.
export function UndoIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M4.4 10.4h10.2a4.8 4.8 0 1 1 0 9.6H8.6" />
      <path d="m8.4 6.4-4 4 4 4" />
    </IconShell>
  );
}

// The merge base: one commit with two branches leaving it. The picture IS the sentence the
// popover header carries — the last commit both branches shared.
export function CompareBaseIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="19.2" r="2.4" />
      <circle cx="5.6" cy="5.2" r="2.4" />
      <circle cx="18.4" cy="5.2" r="2.4" />
      <path d="M12 16.8V13c0-2 -1.6-3.6-3.6-3.6H7.6" />
      <path d="M12 16.8V13c0-2 1.6-3.6 3.6-3.6h.8" />
    </IconShell>
  );
}

// A commit lifted off one line and set down on another — a replay, not a merge.
export function RebaseIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <line x1="5.4" y1="3.6" x2="5.4" y2="20.4" />
      <circle cx="5.4" cy="16.4" r="2.2" />
      <circle cx="18.4" cy="5.6" r="2.2" />
      <path d="M7.8 14 14.6 7.2M11.2 7.2h3.4v3.4" />
    </IconShell>
  );
}

// The octicon git-branch shape: a branch leaving a line. Used for the new-branch target, where
// the noun is the branch itself rather than the act of merging.
export function BranchIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="6.4" cy="4.8" r="2.3" />
      <circle cx="6.4" cy="19.2" r="2.3" />
      <circle cx="17.6" cy="6.8" r="2.3" />
      <line x1="6.4" y1="7.1" x2="6.4" y2="16.9" />
      <path d="M17.6 9.1c0 3.4-2.8 4.6-6.2 5.2-2.6.5-5 1.4-5 2.6" />
    </IconShell>
  );
}

// A ticket stub: a card with a notch on each side and a perforation — a Jira/Linear ticket the PR
// names. Purpose-built so the ticket row never borrows a mark that already means something else.
export function TicketIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M3.5 7.5a1.5 1.5 0 0 1 1.5-1.5h14a1.5 1.5 0 0 1 1.5 1.5v2a2.5 2.5 0 0 0 0 5v2a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-2a2.5 2.5 0 0 0 0-5z" />
      <line x1="14.5" y1="7.5" x2="14.5" y2="9" />
      <line x1="14.5" y1="11.25" x2="14.5" y2="12.75" />
      <line x1="14.5" y1="15" x2="14.5" y2="16.5" />
    </IconShell>
  );
}

// An open book — the workspace's reference library (Activity → Docs). Purpose-built: the docs rail
// line must not borrow the ticket stub or the feed mark beside it.
export function BookIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M12 6.5C10.3 5.2 7.8 4.6 4 4.8v12.6c3.8-.2 6.3.4 8 1.7 1.7-1.3 4.2-1.9 8-1.7V4.8c-3.8-.2-6.3.4-8 1.7z" />
      <line x1="12" y1="6.5" x2="12" y2="19.1" />
    </IconShell>
  );
}

// Two swept bands crossing — Confluence, a wiki-sourced document in the Docs library (drawn in the
// current ink, never the brand blue: a brand hex may not be text colour). Purpose-built, not BookIcon.
export function ConfluenceIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={2} {...rest}>
      <path d="M3.5 17.5c3.2-5 7.4-6.4 12.6-3.9l3.4 1.6" />
      <path d="M20.5 6.5c-3.2 5-7.4 6.4-12.6 3.9L4.5 8.8" />
    </IconShell>
  );
}

// A slanted page block with an N on its face — Notion: a wiki-sourced document in the Docs library and
// the Notion tracker's settings share this one icon (in the current ink, like ConfluenceIcon; never a brand colour as text). Purpose-built, not BookIcon.
export function NotionIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M5 5.5 15.5 4.2 19 6.6v13l-11.2 1-2.8-2.6z" />
      <path d="M5 5.5 7.8 8l11.2-1.4" />
      <path d="M7.8 8v12.6" />
      <path d="M10.5 17V10.3l5 6.5V9.8" />
    </IconShell>
  );
}

// An arrow up out of a tray — adding a file (the Docs drop zone).
export function UploadIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
      <polyline points="7.5 8.5 12 4 16.5 8.5" />
      <line x1="12" y1="4" x2="12" y2="15" />
    </IconShell>
  );
}

// An arrow down into a tray — saving a file (Reports → Download report).
export function DownloadIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
      <polyline points="7.5 10.5 12 15 16.5 10.5" />
      <line x1="12" y1="4" x2="12" y2="15" />
    </IconShell>
  );
}

// A globe — a web page or site as a Docs source (the add-documents wizard's first step).
export function GlobeIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5z" />
    </IconShell>
  );
}

// A bin — removing something for good (a Docs document's "…" menu; it still confirms).
export function TrashIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" />
      <path d="M6.5 7l.9 12a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </IconShell>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
   Pending card types — one purpose-built mark per card type, leading each card's heading and
   each tab / kind chip (`Activity/PendingKindIcon.tsx` maps a card to its mark). Decorative
   everywhere: the words beside them say the same thing. Two cards may share a mark only when
   they ARE one type shown in two places (your red build in My turn and in Needs fixing).
   ───────────────────────────────────────────────────────────────────────────────────────── */

// The ball — "My turn": the ball is in your court.
export function PendingBallIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M5.2 6.8c3.6 1.6 4.9 5.8 3 10.4" />
      <path d="M18.8 17.2c-3.6-1.6-4.9-5.8-3-10.4" />
    </IconShell>
  );
}

// An eye with a plus — somebody asked you for a review.
export function PendingReviewRequestIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M2.5 14s3.3-5.5 8.5-5.5 8.5 5.5 8.5 5.5-3.3 5.5-8.5 5.5S2.5 14 2.5 14Z" />
      <circle cx="11" cy="14" r="2.3" />
      <path d="M19 2.5v5M16.5 5h5" />
    </IconShell>
  );
}

// An at-sign — you were @-mentioned.
export function PendingMentionIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M15.6 8.4v4.8a2.7 2.7 0 0 0 5.4 0V12a9 9 0 1 0-3.6 7.2" />
    </IconShell>
  );
}

// A speech bubble with an ellipsis — a thread waiting on your reply.
export function PendingReplyOwedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M20.5 11.5a8 8 0 0 1-11.7 7.1L3.5 20l1.4-4.9A8 8 0 1 1 20.5 11.5Z" />
      <path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01" strokeWidth={2.6} />
    </IconShell>
  );
}

// A speech bubble with a reply arrow — somebody replied to you in a thread.
export function PendingThreadReplyIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M20.5 11.5a8 8 0 0 1-11.7 7.1L3.5 20l1.4-4.9A8 8 0 1 1 20.5 11.5Z" />
      <path d="M11 8.5 8 11.5l3 3" />
      <path d="M8 11.5h5a2.5 2.5 0 0 1 2.5 2.5v.5" />
    </IconShell>
  );
}

// Two overlapping bubbles — a PR comment written after yours.
export function PendingCommentAfterIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M14.5 9.5h4a2 2 0 0 1 2 2v8l-3-2.5h-6a2 2 0 0 1-2-2v-1" />
      <path d="M3.5 5.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-6l-3 2.5Z" />
    </IconShell>
  );
}

// A commit with an arrow up out of it — new commits pushed since you looked.
export function PendingPushedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="15.5" r="3" />
      <path d="M12 18.5v3" />
      <path d="M12 12.5V3M8.5 6.5 12 3l3.5 3.5" />
    </IconShell>
  );
}

// A check run crossed out — a failing build on a pull request.
export function PendingBuildFailedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </IconShell>
  );
}

// A default branch line with a cross beside it — the default branch's build is red.
export function PendingTrunkRedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M6 3v18" />
      <circle cx="6" cy="12" r="2.6" />
      <path d="m13.5 8.5 7 7M20.5 8.5l-7 7" />
    </IconShell>
  );
}

// Two paths crossing — a merge conflict.
export function PendingConflictsIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M3 6.5h5l8 11h5" />
      <path d="M3 17.5h5l8-11h5" />
      <path d="M18.5 4 21 6.5 18.5 9M18.5 15l2.5 2.5-2.5 2.5" />
    </IconShell>
  );
}

// A rosette — your pull request was approved.
export function PendingApprovedIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="12" cy="9.5" r="6" />
      <path d="m9.5 9.5 1.8 1.8 3.2-3.6" />
      <path d="M8.6 14.5 7 21l5-2.6 5 2.6-1.6-6.5" />
    </IconShell>
  );
}

// Two lines meeting and landing — ready to merge.
export function PendingLandIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M6.5 3v4a5.5 5.5 0 0 0 11 0V3" />
      <path d="M12 12.5V21" />
      <path d="m8.5 17.5 3.5 3.5 3.5-3.5" />
    </IconShell>
  );
}

// A branch pulling in its base — behind the base branch, needs an update.
export function PendingBehindIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M5.5 3v18" />
      <path d="M18.5 3v6.5a4.5 4.5 0 0 1-4.5 4.5H9" />
      <path d="M12 11 9 14l3 3" />
    </IconShell>
  );
}

// A bell — new activity on your pull request.
export function PendingActivityIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M18 9a6 6 0 0 0-12 0c0 6.5-2.5 8.5-2.5 8.5h17S18 15.5 18 9Z" />
      <path d="M13.7 20.5a2 2 0 0 1-3.4 0" />
    </IconShell>
  );
}

// A speech bubble waiting on its reply (three dots) — a review thread nobody has answered.
export function PendingUnansweredIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17A1.5 1.5 0 0 1 4 15.5Z" />
      <path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" strokeWidth={2.6} />
    </IconShell>
  );
}

// A magnifier with a spark inside — a finished Claude review.
export function PendingClaudeReviewIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="10.5" cy="10.5" r="7" />
      <path d="m15.6 15.6 5.4 5.4" />
      <path d="M10.5 6.8 11.4 9.6l2.8.9-2.8.9-.9 2.8-.9-2.8-2.8-.9 2.8-.9Z" />
    </IconShell>
  );
}

// A pull request with a plus — a new pull request in a repo you follow.
export function PendingNewPrIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <path d="M6 8.4v7.2" />
      <circle cx="17" cy="18" r="2.4" />
      <path d="M17 15.6V11" />
      <path d="M17 2.5v5.5M14.25 5.25h5.5" />
    </IconShell>
  );
}

// An hourglass, sand run through — waiting too long or waiting on something: a review that has been
// waiting (Pending), and a sprint ticket waiting on another unfinished ticket (the This Sprint card
// mark and the board key). ONE hourglass in the app; the sprint card's older outline one is gone.
export function PendingStalledIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M6 3h12M6 21h12" />
      <path d="M7.5 3v2.6a4 4 0 0 0 1.6 3.2L12 11l2.9-2.2a4 4 0 0 0 1.6-3.2V3" />
      <path d="M7.5 21v-2.6a4 4 0 0 1 1.6-3.2L12 13l2.9 2.2a4 4 0 0 1 1.6 3.2V21" />
      <path d="M10 19h4" />
    </IconShell>
  );
}

// A person with a clock — your PR, waiting on someone else's review.
export function PendingWaitingOnOthersIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="8.5" cy="8" r="3.6" />
      <path d="M2.5 20.5v-.5a6 6 0 0 1 8.4-5.5" />
      <circle cx="17" cy="16.5" r="4.5" />
      <path d="M17 14.3v2.4l1.6 1" />
    </IconShell>
  );
}

// A person with a question mark — a pull request nobody has been asked to review.
export function PendingNeedsReviewerIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="9" cy="8" r="3.6" />
      <path d="M2.5 20.5v-.5a6.5 6.5 0 0 1 10-5.5" />
      <path d="M16 14.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4" />
      <path d="M18.5 21h.01" strokeWidth={2.6} />
    </IconShell>
  );
}

// A person beside a stack — how many reviews someone has waiting.
export function PendingReviewLoadIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <circle cx="8.5" cy="8" r="3.6" />
      <path d="M2.5 20.5v-.5a6 6 0 0 1 12 0v.5" />
      <path d="M17 6.5h4.5M17 10.5h4.5M18.5 14.5h3" />
    </IconShell>
  );
}

// A shield with an exclamation mark — a security alert on a pull request.
export function PendingSecurityAlertIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M12 3.2 19 5.8v5.6c0 4.4-3 7.9-7 9.4-4-1.5-7-5-7-9.4V5.8Z" />
      <path d="M12 8.5v4" />
      <path d="M12 15.8h.01" strokeWidth={2.6} />
    </IconShell>
  );
}

// A shield with a tick — a pull request that fixes a known advisory.
export function PendingSecurityFixIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M12 3.2 19 5.8v5.6c0 4.4-3 7.9-7 9.4-4-1.5-7-5-7-9.4V5.8Z" />
      <path d="m9 12 2.2 2.2 4-4.2" />
    </IconShell>
  );
}

// A package with an arrow up — a dependency update.
export function PendingDependencyIcon({ size = 13, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M20.5 8 12 3.5 3.5 8v8l8.5 4.5" />
      <path d="M3.5 8 12 12.5 20.5 8" />
      <path d="M12 12.5v8" />
      <path d="M18 21v-6.5M15.5 17l2.5-2.5 2.5 2.5" />
    </IconShell>
  );
}

// ── THE SHELL (the redesign's sidebar, top bar and bottom bar) ───────────────────────────────

// The My Turn notifications bell. `filled` = notifications are on (the pressed state's second,
// non-colour signal). Was an inline SVG in App.tsx.
export function BellIcon({ size = 14, filled = false, ...rest }: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width={renderedIconSize(size)}
      height={renderedIconSize(size)}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={rest.className}
      aria-hidden={rest.title == null ? true : undefined}
      role={rest.title != null ? 'img' : undefined}
    >
      {rest.title != null && <title>{rest.title}</title>}
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

// Three bars: opens the sidebar drawer on a narrow screen.
export function MenuIcon({ size = 16, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="20" y2="17" />
    </IconShell>
  );
}

// A keyboard: the shortcut sheet.
export function KeyboardIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.8} {...rest}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9" />
    </IconShell>
  );
}

// An in-tray: the Activity destinations as a whole. Was PinnedTabsBar's inline ActivityIcon.
export function InboxIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </IconShell>
  );
}

// Four bars of different heights: a flow-metric drill-down. Was PinnedTabsBar's inline MetricsIcon.
export function BarsIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} {...rest}>
      <line x1="4" y1="20" x2="4" y2="12" />
      <line x1="10" y1="20" x2="10" y2="6" />
      <line x1="16" y1="20" x2="16" y2="14" />
      <line x1="20" y1="20" x2="20" y2="9" />
    </IconShell>
  );
}

// A repository (book with a spine bookmark): the sidebar's Repositories group.
export function RepoIcon({ size = 14, ...rest }: IconProps): JSX.Element {
  return (
    <IconShell size={size} strokeWidth={1.9} {...rest}>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z" />
      <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" />
      <path d="M9 3v7l2-1.5L13 10V3" />
    </IconShell>
  );
}
