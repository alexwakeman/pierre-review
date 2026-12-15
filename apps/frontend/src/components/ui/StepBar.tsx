import { Fragment, type ReactNode } from 'react';
import { CheckIcon } from '../Icons.js';
import { cx, FOCUS_RING } from './cx.js';

// THE STEP BAR (the AI Fix tab's "Choose · Setup · Plan · Fix · Check · Push"): one disc per step, its name
// and ONE short fact under it ("16 items", "2 turns", "14 tests pass"). A step is done (a tick), the
// current one (a filled disc; `aria-current="step"`), waiting (an empty ring) or skipped (a dashed
// ring). The state is said in words to a screen reader, so colour is never the only signal. A step
// with `onClick` is a real button. Wraps on a phone; the joining rules are decorative.

export type StepState = 'done' | 'current' | 'waiting' | 'skipped';

export interface Step {
  /** Stable key. */
  id: string;
  label: string;
  /** One short fact under the label. */
  fact?: ReactNode;
  state: StepState;
  /** Makes the step a button (go to that step's view). */
  onClick?: () => void;
  /** The button's tooltip / extra description. */
  title?: string;
}

const STATE_WORD: Record<StepState, string> = {
  done: 'done',
  current: 'current step',
  waiting: 'waiting',
  skipped: 'skipped',
};

function StepDisc({ state, tone }: { state: StepState; tone: 'accent' | 'ai' }): JSX.Element {
  const current = tone === 'ai' ? 'border-ai-signal-fill bg-ai-signal-fill' : 'border-ui-accent bg-ui-accent';
  return (
    <span
      aria-hidden
      className={cx(
        'flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2',
        state === 'done' && 'border-ui-success bg-ui-success text-ui-bg',
        state === 'current' && current,
        state === 'waiting' && 'border-ui-mute bg-transparent',
        state === 'skipped' && 'border-dashed border-ui-mute bg-transparent',
      )}
    >
      {state === 'done' && <CheckIcon size={9} />}
    </span>
  );
}

export function StepBar({
  steps,
  label,
  currentTone = 'accent',
  trailing,
  className,
}: {
  steps: readonly Step[];
  /** The list's accessible name ("Fix steps"). */
  label: string;
  /** The current step's disc: the accent, or the AI violet while an agent runs. */
  currentTone?: 'accent' | 'ai';
  /** Controls at the end of the bar (the run's settings, a "more" menu). */
  trailing?: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div className={cx('flex flex-wrap items-center gap-x-1.5 gap-y-2', className)}>
      <ol aria-label={label} className="m-0 flex list-none flex-wrap items-center gap-x-1.5 gap-y-1 p-0">
        {steps.map((s, i) => {
          const body = (
            <>
              <StepDisc state={s.state} tone={currentTone} />
              <span className="min-w-0 text-left">
                <span className={cx('block text-body font-semibold', s.state === 'waiting' || s.state === 'skipped' ? 'text-ui-mute' : 'text-ui-ink')}>
                  {s.label}
                  <span className="sr-only">, {STATE_WORD[s.state]}</span>
                </span>
                {s.fact != null && s.fact !== '' && <span className="block text-meta text-ui-mute">{s.fact}</span>}
              </span>
            </>
          );
          const box = cx(
            'flex items-center gap-2 rounded-ui py-1 pl-1.5 pr-3',
            s.state === 'current' && 'bg-ui-sel',
          );
          return (
            <Fragment key={s.id}>
              {i > 0 && <li aria-hidden className="hidden h-0.5 w-[18px] shrink-0 bg-ui-line sm:block" />}
              <li aria-current={s.state === 'current' ? 'step' : undefined} className="flex">
                {s.onClick != null ? (
                  <button
                    type="button"
                    onClick={s.onClick}
                    title={s.title}
                    className={cx(box, 'hover:bg-ui-hover touch:min-h-10', FOCUS_RING)}
                  >
                    {body}
                  </button>
                ) : (
                  <span className={box} title={s.title}>
                    {body}
                  </span>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {trailing != null && <div className="ml-auto flex items-center gap-2">{trailing}</div>}
    </div>
  );
}
