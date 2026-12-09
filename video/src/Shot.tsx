// A window onto one still of the real app, with a camera that moves over it and outlines
// that sit on real elements (their rectangles come from capture.mjs, read off the page).
import { Img, interpolate, staticFile } from 'remotion';
import data from '../public/shots/shots.json';
import { IN_OUT, ramp } from './motion';
import { C, SPECTRUM } from './theme';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ShotMeta {
  w: number;
  h: number;
  boxes: Record<string, Box>;
}
const SHOTS = data.shots as unknown as Record<string, ShotMeta>;

/** Where the camera looks at frame `f`: the centre in the still's CSS px, and the zoom
 *  (video px per CSS px). */
export interface CameraKey {
  f: number;
  cx: number;
  cy: number;
  z: number;
}
export interface Highlight {
  box: string;
  from: number;
  to: number;
  pad?: number;
}

export function Shot({
  name,
  frame,
  width,
  height,
  camera,
  highlights = [],
}: {
  name: string;
  frame: number;
  width: number;
  height: number;
  camera: CameraKey[];
  highlights?: Highlight[];
}): JSX.Element {
  const meta = SHOTS[name];
  if (!meta) throw new Error(`No still named "${name}": run \`node video/capture.mjs\``);
  const fs = camera.map((k) => k.f);
  const at = (pick: (k: CameraKey) => number): number =>
    camera.length === 1
      ? pick(camera[0] as CameraKey)
      : interpolate(frame, fs, camera.map(pick), { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: IN_OUT });
  // ⚠ A HELD VIEW IS DEAD STILL. A constant slow push-in resampled the app's small text on
  // every frame: it shimmered, read as grain, and cost most of the file's bytes.
  const z = at((k) => k.z);
  // keep the still's edges outside the window
  const tx = Math.min(0, Math.max(width - meta.w * z, width / 2 - at((k) => k.cx) * z));
  const ty = Math.min(0, Math.max(height - meta.h * z, height / 2 - at((k) => k.cy) * z));
  return (
    <div
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        borderRadius: 18,
        background: C.surface,
        boxShadow: `0 0 0 1px ${C.line}, 0 40px 120px rgba(0,0,0,0.6), 0 8px 24px rgba(0,0,0,0.4)`,
      }}
    >
      <div style={{ position: 'absolute', left: 0, top: 0, width: meta.w, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${z})` }}>
        <Img src={staticFile(`shots/${name}.png`)} style={{ display: 'block', width: meta.w, height: meta.h }} />
        {highlights.map((h) => {
          const b = meta.boxes[h.box];
          if (!b) throw new Error(`Still "${name}" has no box "${h.box}"`);
          const on = Math.min(ramp(frame, h.from, 10), 1 - ramp(frame, h.to - 8, 8));
          if (on <= 0) return null;
          const pad = h.pad ?? 6;
          const grow = (1 - on) * 6;
          return (
            <div
              key={h.box}
              style={{
                position: 'absolute',
                left: b.x - pad - grow,
                top: b.y - pad - grow,
                width: b.w + 2 * (pad + grow),
                height: b.h + 2 * (pad + grow),
                borderRadius: 8,
                opacity: on,
                background: 'rgba(254, 156, 0, 0.07)',
                boxShadow: `0 0 0 ${2 / z}px ${SPECTRUM.amber}, 0 0 ${28 / z}px rgba(254, 156, 0, 0.4)`,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
