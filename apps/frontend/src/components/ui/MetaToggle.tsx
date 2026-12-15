// A QUIET TEXT BUTTON THAT SHOWS OR HIDES A PANEL: its label, then a chevron that points down while the
// panel is closed and up while it is open. The AI Review band's meta row ("Design", "Add tickets") and the
// story view's "Design" button and narrow "Ticket as written" row use this ONE button, so a show/hide reads the same on both screens.
// Without `expanded` it is a plain quiet link-button (no caller uses that form today).
import type { ReactNode } from 'react';
import { ChevronIcon } from '../Icons.js';
import { cx, FOCUS_RING } from './cx.js';

export function MetaToggle({
  onClick,
  expanded,
  children,
  title,
  controls,
  testId,
}: {
  onClick: () => void;
  expanded?: boolean;
  children: ReactNode;
  title?: string;
  /** The id of the panel it shows. */
  controls?: string;
  testId?: string;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-controls={controls}
      title={title}
      data-testid={testId}
      className={cx('hit inline-flex items-center gap-1 rounded-ui text-meta font-medium text-ui-ink hover:underline', FOCUS_RING)}
    >
      {children}
      {expanded != null && <ChevronIcon dir={expanded ? 'up' : 'down'} size={10} className="text-ui-mute" />}
    </button>
  );
}
