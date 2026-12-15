// THE ONE SECTION SHELL of the Claude Review pane. Every section of that pane — the run controls,
// Claude's review, CI failures, Review threads, Findings, Story check, Review
// chat, Post to GitHub, Reviews and actions — renders through this, so the hierarchy reads the same
// everywhere:
//
//   pane → SECTION (strong border, a tinted header band: title + count pills + ⓘ + actions)
//        → card (each component's own lighter border)
//
// ⚠ Do not hand-roll a section header inside the pane: the user reported the old mix (some
// sections boxed, some bare, one with no header at all, titles in three sizes) as unreadable.
// Titles are sentence case and all the same size; the count pills sit right after the title.
//
// THE REDESIGN'S QUIET SECTIONS (docs/redesign/DESIGN.md): inside `<QuietReviewSections>` (the AI
// Review and AI Fix tabs, the story view) a section is a 15px title over its content — no box, no
// band; sections are separated by space and items by tone. Outside it (Settings) the boxed shell
// stays until that screen is redesigned.
import { createContext, useContext, type ReactNode } from 'react';
import { ChevronIcon } from './Icons.js';
import { cx, FOCUS_RING } from './ui/index.js';

const QuietContext = createContext(false);

/** Every ReviewSection under this draws quiet (title + content, no box). */
export function QuietReviewSections({ children }: { children: ReactNode }): JSX.Element {
  return <QuietContext.Provider value>{children}</QuietContext.Provider>;
}

/** A COLLAPSIBLE section: the title IS the show/hide button (the shared chevron, `aria-expanded`). */
export interface SectionToggle {
  open: boolean;
  onToggle: () => void;
  // The id of the body it shows and hides.
  controls?: string;
}

export function ReviewSection({
  title,
  pills,
  info,
  actions,
  children,
  section,
  toggle,
}: {
  title: string;
  // Count pills / short status chips, right after the title.
  pills?: ReactNode;
  // An <InfoButton> explaining the section (instead of a blurb under the title).
  info?: ReactNode;
  // Right-aligned controls in the header row.
  actions?: ReactNode;
  // Absent ⇒ a header-only section (no body, no rule under the header).
  children?: ReactNode;
  // The AI Review tab's section nav reaches this section (`data-review-section`, RailLayout.tsx).
  section?: string;
  // Collapsible: the title becomes the show/hide button (the caller renders the body only while open).
  toggle?: SectionToggle;
}): JSX.Element {
  const hasBody = children != null && children !== false;
  const quiet = useContext(QuietContext);
  // The title: plain, or (collapsible) the button that shows and hides the body.
  const heading = (cls: string): JSX.Element =>
    toggle != null ? (
      <h3 className={cls}>
        <button
          type="button"
          onClick={toggle.onToggle}
          aria-expanded={toggle.open}
          aria-controls={toggle.controls}
          className={cx('hit inline-flex items-center gap-2 rounded-ui bg-transparent p-0 text-left touch:min-h-10', FOCUS_RING)}
        >
          <ChevronIcon dir={toggle.open ? 'down' : 'right'} size={12} className="text-ui-mute" />
          {title}
        </button>
      </h3>
    ) : (
      <h3 className={cls}>{title}</h3>
    );
  if (quiet) {
    return (
      <section
        aria-label={title}
        className={section != null ? 'min-w-0 scroll-mt-4 focus:outline-none' : 'min-w-0'}
        data-review-section={section}
      >
        <header className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 pb-2">
          {heading('text-title text-ui-ink')}
          {pills}
          {info}
          {actions != null && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
        {hasBody && <div className="space-y-2 text-body text-ui-ink">{children}</div>}
      </section>
    );
  }
  return (
    <section
      aria-label={title}
      className={section != null ? 'scroll-mt-4 rounded-ui bg-ui-surface focus:outline-none' : 'rounded-ui bg-ui-surface'}
      data-review-section={section}
    >
      <header
        className={`flex flex-wrap items-center gap-x-2 gap-y-1 bg-ui-surface px-3 py-2 ${
          hasBody ? 'rounded-t-ui border-b border-ui-line' : 'rounded-ui'
        }`}
      >
        {heading('text-body font-semibold text-ui-ink')}
        {pills}
        {info}
        {actions != null && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {hasBody && <div className="space-y-2 px-3 py-3 text-body">{children}</div>}
    </section>
  );
}

// A count pill for a section header ("3 findings"). Neutral; a coloured status chip is the caller's.
export function SectionCount({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span className="inline-flex shrink-0 items-center rounded-ui bg-ui-raise px-1.5 py-0.5 text-meta font-medium tabular-nums text-ui-mute">
      {children}
    </span>
  );
}
