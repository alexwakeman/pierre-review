// The landing's house style, read from the landing itself: the Albert Sans files, the
// spectrum and the colour runs (apps/landing/src/components/arcs/geometry.ts), the product
// name and command (apps/landing/src/lib/site.ts). The ground and ink values mirror
// apps/landing/src/board.css; keep them in step.
import { continueRender, delayRender } from 'remotion';
import f400 from '../../apps/landing/src/fonts/albert-sans-latin-400-normal.woff2';
import f500 from '../../apps/landing/src/fonts/albert-sans-latin-500-normal.woff2';
import f600 from '../../apps/landing/src/fonts/albert-sans-latin-600-normal.woff2';
import { RUNS, SPECTRUM } from '../../apps/landing/src/components/arcs/geometry';
import type { RunName } from '../../apps/landing/src/components/arcs/geometry';

export { RUNS, SPECTRUM };
export type { RunName };
export { FREE_TEAM_SIZE, INSTALL_COMMAND, SITE_NAME } from '../../apps/landing/src/lib/site';

export const C = {
  bg: '#0f1012',
  surface: '#1a1b1e',
  surface2: '#24252a',
  line: '#2e2f35',
  ink: '#f1f1ef',
  muted: '#a9a69f',
  dark: '#121110',
  deep: { dusk: '#18152a', meadow: '#10201e', bloom: '#23111d' },
} as const;

export const FONT = "'Albert Sans', system-ui, sans-serif";
export const MONO = "ui-monospace, 'SF Mono', Menlo, 'DejaVu Sans Mono', monospace";

export const FPS = 30;
export const W = 1920;
export const H = 1080;

/** A run as a CSS gradient. */
export const runGradient = (run: RunName, deg = 90): string => `linear-gradient(${deg}deg, ${RUNS[run].join(', ')})`;

// Fonts load once, before the first frame is drawn.
if (typeof document !== 'undefined') {
  const handle = delayRender('Albert Sans');
  Promise.all(
    ([[400, f400], [500, f500], [600, f600]] as const).map(async ([weight, url]) => {
      const face = new FontFace('Albert Sans', `url(${url}) format('woff2')`, { weight: String(weight) });
      document.fonts.add(await face.load());
    }),
  ).then(
    () => continueRender(handle),
    (err: unknown) => {
      console.error(err);
      continueRender(handle);
    },
  );
}
