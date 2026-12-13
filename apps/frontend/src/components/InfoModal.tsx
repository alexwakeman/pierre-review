import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  shift,
  size,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { usePlacedFloating } from './ui/floating.js';
import { claimActivePopover, closeActivePopover } from '../lib/activePopover.js';
import { CloseIcon, InfoIcon } from './Icons.js';
import { ESCAPE_OWNER_ATTR } from '../lib/escapeOwner.js';

// A PANEL'S EXPLANATION, BEHIND AN "i". The page keeps figures, charts and the one-line disclosures;
// how a panel is read — what it counts, which rule decides a verdict, what it leaves out — moves in
// here. The "i" (`InfoButton`, below) opens a POPOVER anchored to it, never a modal; `InfoModal` is
// kept for content that is not an "i" explanation (the Open PRs ticket story).
//
// ⚠ InfoModal IS A REAL DIALOG. Focus is trapped inside while it is open (Tab cycles between the close button
// and the body, and nothing else on the page), and closing hands focus back to the button that
// opened it.
//
// ⚠ THE BODY TAKES FOCUS, AND OPENS WITH IT. It is the only thing that scrolls, and the arrow keys,
// Page Down and End scroll only the element that has focus — so a dialog focused anywhere else
// leaves a keyboard reader unable to reach anything below the fold.
//
// ⚠ ESCAPE IS CAPTURED. The global keyboard hook turns Escape into "leave this overlay for the
// Timeline"; a capture-phase listener that stops the event is the house pattern (HelpModal) for
// letting a modal close without taking the reader somewhere else as well.

const WIDTH: Record<'md' | 'lg' | 'full', string> = {
  md: 'w-[34rem]',
  lg: 'w-[44rem]',
  // A figure that needs the whole window (the story view's design as lanes).
  full: 'w-[96vw]',
};

export interface InfoModalProps {
  /** The dialog's heading; also its accessible name (aria-labelledby). */
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 'md' = w-[34rem] (default), 'lg' = w-[44rem]; both max-w-[94vw]. 'full' = the window's width. */
  width?: 'md' | 'lg' | 'full';
  /** Opened over another modal (Settings): its Escape closes THIS dialog only (lib/escapeOwner.ts). */
  overModal?: boolean;
}

export function InfoModal({ title, onClose, children, width = 'md', overModal = false }: InfoModalProps): JSX.Element {
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const { refs, context } = useFloating({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
  });
  // A board popover opened from the keyboard would otherwise stay open over this dialog, and take
  // its first Escape (lib/activePopover.ts).
  useEffect(() => {
    closeActivePopover();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <FloatingPortal>
      <div
        className="fixed inset-0 z-[60] flex items-end justify-center bg-ui-scrim/40 sm:items-center sm:p-4 motion-safe:animate-ui-fade"
        role="presentation"
        onClick={(e) => {
          // The backdrop only: a click that started on the dialog and bubbled here is not one.
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <FloatingFocusManager context={context} modal initialFocus={bodyRef} returnFocus>
          <div
            ref={refs.setFloating}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            {...(overModal ? { [ESCAPE_OWNER_ATTR]: '' } : {})}
            className={`flex max-h-[90vh] w-full flex-col rounded-t-xl bg-ui-raise pb-[env(safe-area-inset-bottom)] shadow-2xl shadow-black/30 focus:outline-none motion-safe:animate-ui-sheet-up sm:max-h-[85vh] sm:max-w-[94vw] sm:rounded-ui sm:pb-0 sm:motion-safe:animate-ui-pop ${WIDTH[width]}`}
          >
            <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
              <h2 id={titleId} className="text-title text-ui-ink">
                {title}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close (Esc)"
                title="Close (Esc)"
                className="-mr-1.5 inline-flex h-7 w-7 items-center justify-center rounded-ui text-ui-mute hover:bg-ui-hover hover:text-ui-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:h-10 touch:w-10"
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div
              ref={bodyRef}
              tabIndex={0}
              className="min-h-0 flex-1 space-y-3 overflow-auto rounded-b-ui px-5 pb-5 pt-2 text-body leading-relaxed text-ui-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-accent"
            >
              {children}
            </div>
          </div>
        </FloatingFocusManager>
      </div>
    </FloatingPortal>
  );
}

export interface InfoButtonProps {
  /** The popover's heading. The button's accessible name is `About “${title}”`. */
  title: string;
  /** The popover body, rendered only while open. */
  children: ReactNode;
  /** 'md' = 22rem (default), 'lg' = 26rem; both capped at 92vw. */
  width?: 'md' | 'lg';
  /** Colour override for the icon (the AI surface passes 'text-ai-ink'). */
  className?: string;
  /** Inside a MODAL (z-[80]): open above it, and mark the panel a floating layer so a press on it
   *  does not count as "outside" the modal (`useClickOutside`). Default: the page's z-[60]. */
  overModal?: boolean;
}

const POPOVER_WIDTH: Record<'md' | 'lg', string> = {
  md: 'w-[22rem]',
  lg: 'w-[26rem]',
};

/**
 * The "i" beside a panel's title, and the POPOVER it opens — anchored to the button, never a modal.
 *
 * ⚠ A CLICK, NEVER A HOVER (touch and keyboard must reach it). Escape (captured, so the global
 * keyboard hook does not also leave the overlay), an outside press, Tab moving focus out, or the
 * button again closes it; focus returns to the button.
 *
 * ⚠ THE BODY TAKES FOCUS ON OPEN. It is the part that scrolls, and the arrow keys and Page Down
 * scroll only the focused element — a long explanation must stay readable from the keyboard.
 *
 * ⚠ ONE OPEN POPOVER AT A TIME, shared with the Pending "i"s and the chart popovers
 * (lib/activePopover.ts), and a modal opening over the page closes it.
 *
 * ⚠ `data-noactivate` + stopPropagation ON THE PANEL. It renders through a portal and React bubbles
 * portal events through the COMPONENT tree, so a click on its text would otherwise reach a card's
 * or a collapsible header's own onClick.
 */
export function InfoButton({ title, children, width = 'md', className, overModal = false }: InfoButtonProps): JSX.Element {
  return (
    <ClickPopover
      title={title}
      width={width}
      overModal={overModal}
      triggerLabel={`About “${title}”`}
      triggerClassName={(open) =>
        `relative inline-flex shrink-0 items-center justify-center rounded-full p-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-accent touch:after:absolute touch:after:-inset-3 touch:after:content-[''] ${
          className ?? (open ? 'text-ui-ink' : 'text-ui-mute hover:text-ui-ink')
        }`
      }
      trigger={<InfoIcon size={13} />}
    >
      {children}
    </ClickPopover>
  );
}

export interface ClickPopoverProps {
  /** The popover's heading. */
  title: string;
  /** The popover body, rendered only while open. */
  children: ReactNode;
  /** What the trigger button shows. */
  trigger: ReactNode;
  /** The trigger's accessible name. */
  triggerLabel: string;
  /** The trigger's classes, given whether the popover is open. */
  triggerClassName: (open: boolean) => string;
  width?: 'md' | 'lg';
  /** Keep the trigger's click from reaching a clickable card or row around it. */
  isolate?: boolean;
  testId?: string;
  /** See `InfoButtonProps.overModal`. */
  overModal?: boolean;
}

/**
 * THE CLICK POPOVER behind `InfoButton`, with any trigger — the blast-radius chip opens its reasons
 * through it. Every rule in `InfoButton`'s note above holds for both.
 */
export function ClickPopover({
  title,
  children,
  trigger,
  triggerLabel,
  triggerClassName,
  width = 'md',
  isolate = false,
  testId,
  overModal = false,
}: ClickPopoverProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const { refs, floatingStyles, context } = usePlacedFloating({
    open,
    onOpenChange: setOpen,
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(6),
      flip({ fallbackPlacements: ['bottom-end', 'top-start', 'top-end'] }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${Math.max(160, Math.min(availableHeight, 448))}px`;
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });
  const dismiss = useDismiss(context, { escapeKey: false });
  const { getReferenceProps, getFloatingProps } = useInteractions([dismiss]);

  useEffect(() => {
    if (!open) return;
    return claimActivePopover(() => setOpen(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  return (
    <>
      <button
        ref={refs.setReference}
        {...getReferenceProps()}
        type="button"
        onClick={(e) => {
          if (isolate) e.stopPropagation();
          setOpen((o) => !o);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={triggerLabel}
        data-testid={testId}
        className={triggerClassName(open)}
      >
        {trigger}
      </button>
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={bodyRef} returnFocus>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              {...getFloatingProps({ onClick: (e) => e.stopPropagation() })}
              role="dialog"
              aria-labelledby={titleId}
              data-noactivate
              {...(overModal ? { 'data-floating-layer': '' } : {})}
              className={`${overModal ? 'z-[85]' : 'z-[60]'} flex ${POPOVER_WIDTH[width]} max-w-[92vw] cursor-default flex-col rounded-ui bg-ui-raise text-ui-ink shadow-xl shadow-black/25 ring-1 ring-ui-line motion-safe:animate-ui-pop`}
            >
              <p
                id={titleId}
                className="px-3.5 pt-3 text-body font-semibold text-ui-ink"
              >
                {title}
              </p>
              <div
                ref={bodyRef}
                tabIndex={0}
                className="min-h-0 flex-1 space-y-2 overflow-auto rounded-b-ui px-3.5 pb-3.5 pt-1.5 text-meta leading-relaxed text-ui-mute focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-accent"
              >
                {children}
              </div>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
