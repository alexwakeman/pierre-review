import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FloatingPortal } from '@floating-ui/react';
import { claimActivePopover } from '../../lib/activePopover.js';
import { cx, FOCUS_RING } from './cx.js';
import { useAnchoredFloat } from './floating.js';
import { Kbd } from './Kbd.js';
import { useIsPhone } from './media.js';

// THE MENU (docs/redesign/DESIGN.md § Menus).
//
// A button that opens a list of actions (`role="menu"`). It holds the app's ONE popover slot while
// open (lib/activePopover.ts), so opening it closes any other popover and the page's single-letter
// shortcuts stand down. Keys: ↓/↑ move (wrapping), Home/End, a letter jumps to the next item
// starting with it, Enter/Space run, Escape and Tab close and return focus to the trigger. On a
// phone it opens as a bottom sheet with 44px items.

/** A `Menu` item's look, for a panel whose rows are not plain actions (the review list's ⋯ menu):
 *  icon slot, label, the same height and hover. */
export const MENU_ROW =
  'flex w-full items-center gap-2 rounded-ui px-2 h-8 touch:h-11 text-left text-body text-ui-ink hover:bg-ui-hover disabled:cursor-not-allowed disabled:opacity-50';
export const MENU_ROW_ICON = 'flex w-4 shrink-0 items-center justify-center text-ui-mute';

export type MenuEntry =
  | {
      id: string;
      label: ReactNode;
      /** Plain text for type-ahead when `label` is not a string. */
      text?: string;
      icon?: ReactNode;
      kbd?: string;
      hint?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { separator: true; id: string }
  | { heading: string; id: string };

type ActionEntry = Extract<MenuEntry, { onSelect: () => void }>;

function isAction(e: MenuEntry): e is ActionEntry {
  return 'onSelect' in e;
}

/** The keys every menu shares: ↓/↑ (wrapping), Home/End, a letter jumps, Enter/Space run. Escape
 *  and Tab are the caller's (a trigger menu returns focus; a context menu returns it elsewhere). */
function useMenuNav(items: readonly MenuEntry[]): {
  actions: ActionEntry[];
  enabled: number[];
  active: number;
  setActive: (i: number) => void;
  onNavKey: (e: React.KeyboardEvent, run: (i: number) => void) => boolean;
} {
  const [active, setActive] = useState(0);
  const actions = items.filter(isAction);
  const enabled = actions.map((a, i) => (a.disabled ? -1 : i)).filter((i) => i >= 0);
  const move = (delta: 1 | -1): void => {
    if (enabled.length === 0) return;
    const pos = enabled.indexOf(active);
    const next = enabled[(pos + delta + enabled.length) % enabled.length];
    if (next != null) setActive(next);
  };
  const onNavKey = (e: React.KeyboardEvent, run: (i: number) => void): boolean => {
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Home') setActive(enabled[0] ?? 0);
    else if (e.key === 'End') setActive(enabled[enabled.length - 1] ?? 0);
    else if (e.key === 'Enter' || e.key === ' ') run(active);
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      const ch = e.key.toLowerCase();
      const order = [...enabled.filter((i) => i > active), ...enabled.filter((i) => i <= active)];
      const hit = order.find((i) => {
        const a = actions[i];
        const text = a?.text ?? (typeof a?.label === 'string' ? a.label : '');
        return text.toLowerCase().startsWith(ch);
      });
      if (hit == null) return false;
      setActive(hit);
    } else return false;
    e.preventDefault();
    return true;
  };
  return { actions, enabled, active, setActive, onNavKey };
}

/** The entries, drawn the same in every menu. */
function MenuEntries({
  items,
  active,
  phone,
  run,
  setActive,
}: {
  items: readonly MenuEntry[];
  active: number;
  phone: boolean;
  run: (i: number) => void;
  setActive: (i: number) => void;
}): JSX.Element {
  let actionIndex = -1;
  return (
    <>
      {items.map((it) => {
        if ('separator' in it) return <div key={it.id} role="separator" className="my-1 h-px bg-ui-line" />;
        if ('heading' in it)
          return (
            <div key={it.id} role="presentation" className="px-2 pb-1 pt-2 text-meta text-ui-faint">
              {it.heading}
            </div>
          );
        actionIndex += 1;
        const i = actionIndex;
        return (
          <button
            key={it.id}
            type="button"
            role="menuitem"
            data-menu-index={i}
            tabIndex={i === active ? 0 : -1}
            aria-disabled={it.disabled || undefined}
            onClick={() => run(i)}
            onMouseMove={() => !it.disabled && setActive(i)}
            className={cx(
              'flex w-full items-center gap-2 rounded-ui px-2 text-left text-body',
              phone ? 'h-11' : 'h-8',
              it.disabled ? 'cursor-not-allowed text-ui-faint' : it.danger ? 'text-ui-danger' : 'text-ui-ink',
              i === active && !it.disabled && 'bg-ui-hover',
              FOCUS_RING,
              'focus-visible:ring-inset focus-visible:ring-offset-0',
            )}
          >
            {it.icon != null && <span className="flex w-4 shrink-0 items-center text-ui-mute">{it.icon}</span>}
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.hint != null && <span className="shrink-0 text-meta text-ui-faint">{it.hint}</span>}
            {it.kbd != null && <Kbd>{it.kbd}</Kbd>}
          </button>
        );
      })}
    </>
  );
}

export function Menu({
  trigger,
  items,
  label,
  align = 'start',
  side = 'bottom',
  className,
}: {
  /** Render the trigger; spread `props` onto a <button> (Button / IconButton accept them). */
  trigger: (props: {
    ref: (el: HTMLButtonElement | null) => void;
    onClick: () => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    'aria-controls': string | undefined;
  }) => ReactNode;
  items: readonly MenuEntry[];
  /** The menu's accessible name. */
  label: string;
  align?: 'start' | 'end';
  /** Open below the trigger (default) or above it (a control at the foot of the sidebar). */
  side?: 'bottom' | 'top';
  className?: string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const { actions, enabled, active, setActive, onNavKey } = useMenuNav(items);
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // The menu is portalled and mounts a render after `open` flips: focus follows the element.
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);
  const phone = useIsPhone();
  const float = useAnchoredFloat({ open: open && !phone, side, align, maxHeight: 320 });

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const release = claimActivePopover(() => setOpen(false));
    const onDown = (e: PointerEvent): void => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      release();
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) menuEl?.querySelector<HTMLElement>(`[data-menu-index="${active}"]`)?.focus();
  }, [open, active, menuEl]);

  const openAt = (where: 'first' | 'last'): void => {
    setActive(where === 'first' ? (enabled[0] ?? 0) : (enabled[enabled.length - 1] ?? 0));
    setOpen(true);
  };

  const run = (i: number): void => {
    const a = actions[i];
    if (!a || a.disabled) return;
    close();
    a.onSelect();
  };

  const onMenuKey = (e: React.KeyboardEvent): void => {
    if (onNavKey(e, run)) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') close(false);
  };

  // A capture-phase Escape so the app's global Esc (useKeyboard) never also fires.
  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, [open, close]);

  return (
    <div className={cx('relative inline-flex', className)}>
      {trigger({
        ref: (el) => {
          triggerRef.current = el;
          float.refs.setReference(el);
        },
        onClick: () => (open ? close() : openAt('first')),
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            openAt('first');
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            openAt('last');
          }
        },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? menuId : undefined,
      })}
      {open && (
        <FloatingPortal>
          {phone && <div className="fixed inset-0 z-[90] bg-ui-scrim/40 motion-safe:animate-ui-fade" aria-hidden />}
          <div
            ref={(el) => {
              menuRef.current = el;
              setMenuEl(el);
              if (!phone) float.refs.setFloating(el);
            }}
            style={phone ? undefined : float.floatingStyles}
            id={menuId}
            data-floating-layer=""
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKey}
            className={cx(
              'z-[90] overflow-y-auto overscroll-contain bg-ui-raise p-1 shadow-xl shadow-black/20',
              phone
                ? 'fixed inset-x-0 bottom-0 max-h-[70vh] rounded-t-xl pb-[max(8px,env(safe-area-inset-bottom))] motion-safe:animate-ui-sheet-up'
                : 'min-w-[200px] rounded-ui motion-safe:animate-ui-pop',
            )}
          >
            <MenuEntries items={items} active={active} phone={phone} run={run} setActive={setActive} />
          </div>
        </FloatingPortal>
      )}
    </div>
  );
}

/**
 * A RIGHT-CLICK MENU (docs/redesign/DESIGN.md § Menus): the same entries, keys and look as `Menu`,
 * opened at a POINT (the click, or a row's corner for Shift+F10 / the context-menu key) instead of
 * from a trigger. Portalled and placed `fixed`, so it flips and shifts to stay in the viewport; on a
 * phone it is a bottom sheet. It holds the ONE popover slot, takes focus on its first item, and
 * closes on Escape (which never reaches the app's global Esc), Tab, an outside press or a choice —
 * then hands focus back to `returnFocus` (the list it was opened from).
 */
export function ContextMenu({
  x,
  y,
  items,
  label,
  onClose,
  returnFocus,
}: {
  x: number;
  y: number;
  items: readonly MenuEntry[];
  /** The menu's accessible name. */
  label: string;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
}): JSX.Element {
  const { actions, enabled, active, setActive, onNavKey } = useMenuNav(items);
  const phone = useIsPhone();
  const float = useAnchoredFloat({ open: !phone, maxHeight: 320 });
  const { setReference } = float.refs;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);
  // Latest values for the listeners below, bound once.
  const live = useRef({ onClose, returnFocus });
  live.current = { onClose, returnFocus };

  const close = useCallback((refocus = true) => {
    live.current.onClose();
    if (refocus) live.current.returnFocus?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    setReference({
      getBoundingClientRect: () => ({ x, y, top: y, left: x, right: x, bottom: y, width: 0, height: 0 }) as DOMRect,
    });
  }, [setReference, x, y]);

  // First enabled item active on open (and again if the menu is re-opened somewhere else).
  useEffect(() => {
    setActive(enabled[0] ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y]);

  useEffect(() => {
    menuEl?.querySelector<HTMLElement>(`[data-menu-index="${active}"]`)?.focus({ preventScroll: true });
  }, [active, menuEl]);

  useEffect(() => {
    const release = claimActivePopover(() => live.current.onClose());
    const onDown = (e: PointerEvent): void => {
      if (menuRef.current?.contains(e.target as Node)) return;
      close(false);
    };
    // Capture phase, so the app's global Esc (useKeyboard) never also fires.
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onEsc, true);
    return () => {
      release();
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onEsc, true);
    };
  }, [close]);

  const run = (i: number): void => {
    const a = actions[i];
    if (!a || a.disabled) return;
    close();
    a.onSelect();
  };

  return (
    <FloatingPortal>
      {phone && <div className="fixed inset-0 z-[90] bg-ui-scrim/40 motion-safe:animate-ui-fade" aria-hidden />}
      <div
        ref={(el) => {
          menuRef.current = el;
          setMenuEl(el);
          if (!phone) float.refs.setFloating(el);
        }}
        style={phone ? undefined : float.floatingStyles}
        data-floating-layer=""
        role="menu"
        aria-label={label}
        onKeyDown={(e) => {
          if (onNavKey(e, run)) return;
          if (e.key === 'Tab') {
            e.preventDefault();
            close();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
        className={cx(
          'z-[90] overflow-y-auto overscroll-contain bg-ui-raise p-1 shadow-xl shadow-black/20',
          phone
            ? 'fixed inset-x-0 bottom-0 max-h-[70vh] rounded-t-xl pb-[max(8px,env(safe-area-inset-bottom))] motion-safe:animate-ui-sheet-up'
            : 'min-w-[200px] rounded-ui motion-safe:animate-ui-pop',
        )}
      >
        <MenuEntries items={items} active={active} phone={phone} run={run} setActive={setActive} />
      </div>
    </FloatingPortal>
  );
}
