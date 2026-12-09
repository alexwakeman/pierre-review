// Renders the intro to out/ensemble-intro.mp4 (and a poster frame beside it).
//
//   node render.mjs                 the whole video
//   node render.mjs --frames 0,90   stills of those frames only (out/frame-<n>.png), for a look
//
// CHROMIUM_PATH names a chrome-headless-shell to use; without it Remotion downloads its own.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });

const i = process.argv.indexOf('--frames');
const frames = i > 0 ? process.argv[i + 1].split(',').map(Number) : null;
const browserExecutable = process.env.CHROMIUM_PATH || undefined;

const serveUrl = await bundle({ entryPoint: join(HERE, 'src', 'index.ts'), publicDir: join(HERE, 'public') });
const composition = await selectComposition({ serveUrl, id: 'EnsembleIntro', browserExecutable });
console.log(`${composition.durationInFrames} frames · ${(composition.durationInFrames / composition.fps).toFixed(1)}s`);

if (frames) {
  for (const frame of frames) {
    await renderStill({ composition, serveUrl, frame, output: join(OUT, `frame-${frame}.png`), browserExecutable });
    console.log(`frame ${frame}`);
  }
} else {
  let last = -1;
  await renderMedia({
    composition,
    serveUrl,
    codec: 'h264',
    crf: 18,
    pixelFormat: 'yuv420p',
    outputLocation: join(OUT, 'ensemble-intro.mp4'),
    browserExecutable,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 10) * 10;
      if (pct !== last) console.log(`${(last = pct)}%`);
    },
  });
  await renderStill({ composition, serveUrl, frame: 120, output: join(OUT, 'poster.png'), browserExecutable });
  console.log(`→ ${join(OUT, 'ensemble-intro.mp4')}`);
}
