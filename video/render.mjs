// Renders the video. Two cuts (src/Root.tsx):
//
//   node render.mjs                 the whole video  → out/ensemble-intro.mp4 (+ out/poster.png)
//   node render.mjs --landing       the landing cut  → ../apps/landing/public/media/ensemble-tour.mp4
//                                                      (+ ensemble-tour-poster.jpg), sized for the web
//   node render.mjs [--landing] --frames 0,90        stills of those frames only (out/frame-<n>.png)
//
// CHROMIUM_PATH names a chrome-headless-shell to use; without it Remotion downloads its own.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const MEDIA = join(HERE, '..', 'apps', 'landing', 'public', 'media');
mkdirSync(OUT, { recursive: true });

const LANDING = process.argv.includes('--landing');
const i = process.argv.indexOf('--frames');
const frames = i > 0 ? process.argv[i + 1].split(',').map(Number) : null;
const browserExecutable = process.env.CHROMIUM_PATH || undefined;

const serveUrl = await bundle({ entryPoint: join(HERE, 'src', 'index.ts'), publicDir: join(HERE, 'public') });
const composition = await selectComposition({ serveUrl, id: LANDING ? 'EnsembleLanding' : 'EnsembleIntro', browserExecutable });
console.log(`${composition.id} · ${composition.durationInFrames} frames · ${(composition.durationInFrames / composition.fps).toFixed(1)}s`);

const progress = () => {
  let last = -1;
  return ({ progress: p }) => {
    const pct = Math.floor(p * 10) * 10;
    if (pct !== last) console.log(`${(last = pct)}%`);
  };
};

if (frames) {
  for (const frame of frames) {
    await renderStill({ composition, serveUrl, frame, output: join(OUT, `frame-${frame}.png`), browserExecutable });
    console.log(`frame ${frame}`);
  }
} else if (LANDING) {
  // The page's copy: a slow preset, no sound track at all. ⚠ The CRF is the quality: at 30
  // the app's small text and the bands' edges were visibly grainy. Lower is sharper and larger.
  // ⚠ The poster is the frame the page shows before the video plays: keep POSTER_FRAME on a
  // frame that reads as a still (the first scene, its window and words fully in).
  const POSTER_FRAME = 70;
  mkdirSync(MEDIA, { recursive: true });
  const outputLocation = join(MEDIA, 'ensemble-tour.mp4');
  await renderMedia({
    composition,
    serveUrl,
    codec: 'h264',
    // PNG frames: Remotion's default JPEG frames add their own grain before the encoder sees them.
    imageFormat: 'png',
    crf: 23,
    x264Preset: 'slow',
    pixelFormat: 'yuv420p',
    // Tagged BT.709, or a browser plays the dark ground as black.
    colorSpace: 'bt709',
    muted: true,
    outputLocation,
    browserExecutable,
    onProgress: progress(),
  });
  await renderStill({
    composition,
    serveUrl,
    frame: POSTER_FRAME,
    imageFormat: 'jpeg',
    jpegQuality: 82,
    output: join(MEDIA, 'ensemble-tour-poster.jpg'),
    browserExecutable,
  });
  console.log(`→ ${outputLocation}`);
} else {
  await renderMedia({
    composition,
    serveUrl,
    codec: 'h264',
    // PNG frames: Remotion's default JPEG frames add their own grain before the encoder sees them.
    imageFormat: 'png',
    crf: 18,
    pixelFormat: 'yuv420p',
    // Tagged BT.709, or a browser plays the dark ground as black.
    colorSpace: 'bt709',
    outputLocation: join(OUT, 'ensemble-intro.mp4'),
    browserExecutable,
    onProgress: progress(),
  });
  await renderStill({ composition, serveUrl, frame: 120, output: join(OUT, 'poster.png'), browserExecutable });
  console.log(`→ ${join(OUT, 'ensemble-intro.mp4')}`);
}
