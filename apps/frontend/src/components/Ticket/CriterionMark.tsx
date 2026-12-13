// ONE CRITERION'S MARK — shape AND colour, never colour alone (docs/FRONTEND.md § The story view):
// met = tick, met outside code = comment, partly met = half circle, not met = cross, can't tell = question,
// not checked = ring. On a tinted square, so a row of them reads as the criteria at a glance.
import type { ClaudeTicketCriterionStatus } from '@pierre-review/shared';
import { CRITERION_STATE_WORD } from '../../lib/storyLedger.js';
import { CheckIcon, CloseIcon, CommentIcon, PartialCircleIcon, QuestionIcon, RingIcon } from '../Icons.js';

const TONE: Record<ClaudeTicketCriterionStatus, string> = {
  met: 'bg-ui-success/15 text-ui-success',
  met_outside_code: 'bg-ui-success/15 text-ui-success',
  partly_met: 'bg-ui-warn/15 text-ui-warn',
  not_met: 'bg-ui-danger/15 text-ui-danger',
  unclear: 'bg-ui-warn/15 text-ui-warn',
  not_checked: 'bg-ui-raise text-ui-mute',
};

/** The state word's ink, matching the mark. */
export const CRITERION_WORD_INK: Record<ClaudeTicketCriterionStatus, string> = {
  met: 'text-ui-success',
  met_outside_code: 'text-ui-success',
  partly_met: 'text-ui-warn',
  not_met: 'text-ui-danger',
  unclear: 'text-ui-warn',
  not_checked: 'text-ui-mute',
};

function Glyph({ status }: { status: ClaudeTicketCriterionStatus }): JSX.Element {
  switch (status) {
    case 'met':
      return <CheckIcon size={12} />;
    case 'met_outside_code':
      return <CommentIcon size={12} />;
    case 'partly_met':
      return <PartialCircleIcon size={12} />;
    case 'not_met':
      return <CloseIcon size={11} />;
    case 'unclear':
      return <QuestionIcon size={12} />;
    default:
      return <RingIcon size={11} />;
  }
}

export function CriterionMark({
  status,
  decorative = false,
  className = '',
}: {
  status: ClaudeTicketCriterionStatus;
  /** Words beside it already say the state. */
  decorative?: boolean;
  className?: string;
}): JSX.Element {
  return (
    <span
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': CRITERION_STATE_WORD[status] })}
      className={`inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-ui ${TONE[status]} ${className}`}
    >
      <Glyph status={status} />
    </span>
  );
}
