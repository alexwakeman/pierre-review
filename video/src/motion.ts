import { Easing, interpolate } from 'remotion';

/** The landing's own curve (board.css, ring-gather). */
export const EASE = Easing.bezier(0.22, 0.6, 0.3, 1);
export const IN_OUT = Easing.inOut(Easing.cubic);

const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** 0 → 1 from `from` over `dur` frames, eased. */
export const ramp = (frame: number, from: number, dur: number, easing = EASE): number =>
  interpolate(frame, [from, from + dur], [0, 1], { ...CLAMP, easing });

/** A scene's own fade: up over the first frames, down over the last. 0 frames = no fade. */
export const sceneFade = (frame: number, total: number, inDur: number, outDur: number): number =>
  Math.min(
    inDur > 0 ? ramp(frame, 0, inDur, Easing.linear) : 1,
    outDur > 0 ? 1 - ramp(frame, total - outDur, outDur, Easing.linear) : 1,
  );

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
