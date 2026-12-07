import { useEffect, useRef, type RefObject } from 'react';

/**
 * A ROW MENU ON A LIST (the Open PRs list and the Pending board): a right-click on a row
 * (`[data-row-index]`), or Shift+F10 / the context-menu key while the list has focus, opens the
 * menu for that row — at the click, or (`at` null) at the selected row's corner, which the caller
 * places. `open` answers whether it opened one: a row with no menu (a Pending row about a person
 * or a repository) keeps the browser's own menu.
 *
 * Bound once per list element; the latest `open` and selection are read through a ref.
 */
export function useListContextMenu(
  listRef: RefObject<HTMLElement | null>,
  /** Re-bind when the list element appears (it is not rendered while empty). */
  hasList: boolean,
  open: (index: number, at: { x: number; y: number } | null) => boolean,
  selected: number | null,
): void {
  const live = useRef({ open, selected });
  live.current = { open, selected };
  useEffect(() => {
    const ul = listRef.current;
    if (ul == null) return;
    const onContext = (ev: MouseEvent): void => {
      const { open: openAt, selected: at } = live.current;
      const li = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-row-index]') : null;
      // A right-click on a row; the context-menu key on the list (the event lands on the list).
      if (li != null && ul.contains(li)) {
        if (openAt(Number(li.dataset.rowIndex), { x: ev.clientX, y: ev.clientY })) ev.preventDefault();
      } else if (ev.target === ul && at != null) {
        if (openAt(at, null)) ev.preventDefault();
      }
    };
    const onKey = (ev: KeyboardEvent): void => {
      const { open: openAt, selected: at } = live.current;
      if (at == null || !(ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) return;
      if (openAt(at, null)) ev.preventDefault();
    };
    ul.addEventListener('contextmenu', onContext);
    ul.addEventListener('keydown', onKey);
    return () => {
      ul.removeEventListener('contextmenu', onContext);
      ul.removeEventListener('keydown', onKey);
    };
  }, [listRef, hasList]);
}
