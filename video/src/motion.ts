import { Easing, interpolate } from 'remotion';

/** The landing's own curve (board.css, ring-gather). */
export const EASE = Easing.bezier(0.22, 0.6, 0.3, 1);
export const IN_OUT = Easing.inOut(Easing.cubic);

const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** 0 → 1 from `from` over `dur` frames, eased. */
export const ramp = (frame: number, from: number, dur: number, easing = EASE): number =>
  interpolate(frame, [from, from + dur], [0, 1], { ...CLAMP, easing });

/** A scene's own fade: up over the first frames, down over the last. */
export const sceneFade = (frame: number, total: number, inDur = 10, outDur = 12): number =>
  Math.min(ramp(frame, 0, inDur, Easing.linear), 1 - ramp(frame, total - outDur, outDur, Easing.linear));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
