import { DERIVED_STATE_META } from '../../lib/ui.js';
import type { ReactNode, Ref } from 'react';
import {
  QUEUE_GROUP_LABEL,
  QUEUE_GROUP_ORDER,
  QUEUE_MARK_LABEL,
  queueCountsSentence,
  type QueueCounts,
  type QueueGroup,
  type QueueItem,
} from '../../lib/reviewQueue.js';
import { BlockerMarkIcon, CheckIcon, ChecksMarkIcon, ChevronIcon, MinorMarkIcon, QuestionMarkIcon, ToFixMarkIcon } from '../Icons.js';
import { cx, FOCUS_RING } from './cx.js';

// THE REVIEW QUEUE'S SHARED PARTS (the redesign brief's "Shared vocabulary"): the group mark, the
// one-line row, the group heading and the thin segmented bar. The AI Review tab's queue and the AI
// Fix picker both draw with these; the fold that decides the group is `lib/reviewQueue.ts`.
//
// A group is SHAPE + COLOUR, never colour alone: Blocker = red diamond, To fix = amber triangle,
// Question = blue ring, Minor = grey bar (quiet), SonarCloud and CI = ink square, Done = green tick. Colours are `--ui-*` tokens.

/** The ink of each group's mark (text colour; the icons draw in currentColor). */
export const QUEUE_GROUP_INK: Record<QueueGroup, string> = {
  blocker: 'text-ui-danger',
  to_fix: 'text-ui-warn',
  question: 'text-ui-accent',
  minor: 'text-ui-mute',
  checks: 'text-ui-ink',
  done: 'text-ui-success',
};

/** The fill of each group's segment in the bar (Minor and Done are quieter). */
export const QUEUE_GROUP_FILL: Record<QueueGroup, string> = {
  blocker: 'bg-ui-danger',
  to_fix: 'bg-ui-warn',
  question: 'bg-ui-accent',
  minor: 'bg-ui-mute/50',
  checks: 'bg-ui-ink/60',
  done: 'bg-ui-success/45',
};

/**
 * A group's mark: its shape in its colour, named for a screen reader ("Blocker"). `decorative` hides
 * it from assistive tech when the words beside it already say the group (a heading).
 */
export function QueueGroupMark({
  group,
  size = 10,
  decorative = false,
  className,
}: {
  group: QueueGroup;
  size?: number;
  decorative?: boolean;
  className?: string;
}): JSX.Element {
  const Icon =
    group === 'blocker'
      ? BlockerMarkIcon
      : group === 'to_fix'
        ? ToFixMarkIcon
        : group === 'question'
          ? QuestionMarkIcon
          : group === 'minor'
            ? MinorMarkIcon
            : group === 'checks'
              ? ChecksMarkIcon
              : CheckIcon;
  return (
    <span
      className={cx('inline-flex shrink-0 items-center justify-center', QUEUE_GROUP_INK[group], className)}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : QUEUE_GROUP_LABEL[group]}
      aria-hidden={decorative ? true : undefined}
      title={decorative ? undefined : QUEUE_GROUP_LABEL[group]}
    >
      <Icon size={size} />
    </span>
  );
}

/**
 * ONE QUEUE ROW (about 30px): [lead] mark · [ref] title (one line, ellipsis) · [exception mark] · who.
 * The body is a real button (Tab reaches it, Enter / Space press it); `lead` sits OUTSIDE that button
 * (a tick box cannot live inside one). `selected` paints the selection tone and sets `aria-current`.
 * `dim` greys the title (a Done row, an unticked picker row).
 */
export function QueueRow({
  item,
  refLabel,
  sameLabel,
  selected = false,
  dim,
  lead,
  onSelect,
  id,
  buttonRef,
  className,
}: {
  item: Pick<QueueItem, 'group' | 'title' | 'who' | 'mark' | 'openOnGithub'>;
  /** The item's short id ("F1", "T3"), drawn before the title. */
  refLabel?: string;
  /** The quiet count of the other items of its same-issue set ("+2 same"), after the title. */
  sameLabel?: string | null;
  selected?: boolean;
  /** Default: true for a Done row. */
  dim?: boolean;
  /** A slot before the mark, outside the button: the picker's tick box. */
  lead?: ReactNode;
  onSelect: () => void;
  id?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  className?: string;
}): JSX.Element {
  const quiet = dim ?? item.group === 'done';
  return (
    <div
      id={id}
      className={cx(
        'relative flex min-h-[30px] items-center gap-2 px-3 touch:min-h-10',
        selected ? 'bg-ui-sel' : 'hover:bg-ui-hover',
        className,
      )}
    >
      {/* DONE HERE, STILL OPEN ON GITHUB: the "Likely addressed" thread colour, left of the row. */}
      {item.openOnGithub === true && (
        <span
          className="pointer-events-none absolute left-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full"
          style={{ backgroundColor: DERIVED_STATE_META.likely_addressed.color }}
          title="Not resolved on GitHub yet"
          aria-label="Not resolved on GitHub yet"
          role="img"
          data-open-on-github
        />
      )}
      {lead != null && <span className="flex shrink-0 items-center">{lead}</span>}
      <button
        ref={buttonRef}
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={cx(
          'flex min-h-[30px] min-w-0 flex-1 items-center gap-2 rounded-ui bg-transparent p-0 text-left text-body touch:min-h-10',
          FOCUS_RING,
        )}
      >
        <QueueGroupMark group={item.group} className="w-3" />
        {refLabel != null && <span className="shrink-0 font-mono text-meta text-ui-mute">{refLabel}</span>}
        <span className={cx('min-w-0 flex-1 truncate', quiet ? 'text-ui-mute' : 'text-ui-ink')}>{item.title}</span>
        {sameLabel != null && (
          <span className="shrink-0 text-meta text-ui-mute" data-same-issue-count>
            {sameLabel}
          </span>
        )}
        {item.mark != null && <span className="shrink-0 text-meta text-ui-warn">{QUEUE_MARK_LABEL[item.mark]}</span>}
        {item.who != null && item.who !== '' && (
          <span className="max-w-[28%] shrink-0 truncate text-meta text-ui-mute">{item.who}</span>
        )}
      </button>
    </div>
  );
}

/**
 * A group's heading: mark, label, count. With `onToggle` it is a button that opens and closes the
 * group (`aria-expanded`, `controls` = the rows' container id); without, a plain heading. `trailing`
 * sits at the end, outside the toggle (the picker's "tick the section" control).
 */
export function QueueGroupHeading({
  group,
  count,
  open,
  onToggle,
  controls,
  label,
  trailing,
  className,
}: {
  group: QueueGroup;
  count: number;
  /** Whether the rows show (for the toggle's state). Default true. */
  open?: boolean;
  onToggle?: () => void;
  controls?: string;
  /** Overrides the group's word. */
  label?: string;
  trailing?: ReactNode;
  className?: string;
}): JSX.Element {
  const isOpen = open ?? true;
  const body = (
    <>
      <QueueGroupMark group={group} decorative className="w-3" />
      <span className="font-semibold text-ui-ink">{label ?? QUEUE_GROUP_LABEL[group]}</span>
      <span className="text-ui-mute">{count}</span>
      {onToggle != null && <ChevronIcon dir={isOpen ? 'down' : 'right'} size={10} className="text-ui-mute" />}
    </>
  );
  return (
    <div className={cx('flex min-h-7 items-center gap-2 px-3 text-meta', className)}>
      {onToggle != null ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={controls}
          className={cx('flex min-h-7 items-center gap-2 rounded-ui bg-transparent p-0 text-left touch:min-h-10', FOCUS_RING)}
        >
          {body}
        </button>
      ) : (
        <h3 className="m-0 flex items-center gap-2 text-meta font-normal">{body}</h3>
      )}
      {trailing != null && <span className="ml-auto flex items-center gap-2">{trailing}</span>}
    </div>
  );
}

/**
 * THE THIN SEGMENTED BAR: one segment per group with items, sized by count, in group order. One
 * accessible label for the whole bar ("1 blocker, 8 to fix, 2 questions, 4 minor, 9 done"). Draws
 * nothing when every count is zero.
 */
export function QueueSegmentBar({ counts, className }: { counts: QueueCounts; className?: string }): JSX.Element | null {
  const groups = QUEUE_GROUP_ORDER.filter((g) => counts[g] > 0);
  if (groups.length === 0) return null;
  return (
    <div
      role="img"
      aria-label={queueCountsSentence(counts, { includeDone: true })}
      className={cx('flex h-1.5 w-full gap-[3px]', className)}
    >
      {groups.map((g) => (
        <div key={g} className={cx('min-w-[3px] rounded-sm', QUEUE_GROUP_FILL[g])} style={{ flexGrow: counts[g], flexBasis: 0 }} />
      ))}
    </div>
  );
}
