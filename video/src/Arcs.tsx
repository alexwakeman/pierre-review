// The landing's one motif, drawn for video: the banded quarter-circle, the ring of 64
// band lines, and the mark. All geometry comes from the landing and the shared brand mark;
// only the motion (a function of the frame, not of scroll) is written here.
import { useId } from 'react';
import { layoutQuarter, ringLines, SITE_RING } from '../../apps/landing/src/components/arcs/geometry';
import type { Corner, RunName } from '../../apps/landing/src/components/arcs/geometry';
import { brandMark } from '../../packages/shared/src/brand-mark';
import { EASE, lerp } from './motion';

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/**
 * One banded quarter of `size` px. `draw` (0 to 1) reveals it from the pole outwards: a circle
 * centred on the pole grows, so each band appears WHOLE as the circle passes it, the inner bands
 * first. ⚠ Never a stroke-dash draw: a band half drawn reads as a stray stub at the frame's edge.
 * ⚠ No pulse once it is drawn: the bands hold still while the screen beside them plays.
 */
export function Quarter({
  size,
  corner,
  run,
  draw = 1,
  bands = 16,
  style,
}: {
  size: number;
  corner: Corner;
  run: RunName;
  draw?: number;
  bands?: number;
  style?: React.CSSProperties;
}): JSX.Element | null {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const R = 100;
  const cx = corner === 'br' || corner === 'tr' ? R : 0;
  const cy = corner === 'br' || corner === 'bl' ? R : 0;
  const l = layoutQuarter({ cx, cy, R, corner, run, n: bands });
  const t = EASE(clamp01(draw));
  if (t <= 0) return null;
  // Past the outer band's outer edge at t = 1 (the widest band is well under 0.15 R).
  const reach = R * 1.15 * t;
  return (
    <svg viewBox={`0 0 ${R} ${R}`} width={size} height={size} style={{ overflow: 'visible', ...style }}>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={l.line[0]} y1={l.line[1]} x2={l.line[2]} y2={l.line[3]}>
          {l.stops.map((c, j) => (
            <stop key={j} offset={j / (l.stops.length - 1)} stopColor={c} />
          ))}
        </linearGradient>
        <clipPath id={`${id}c`}>
          <circle cx={l.ox} cy={l.oy} r={reach} />
        </clipPath>
      </defs>
      <g fill="none" stroke={`url(#${id})`} clipPath={t < 1 ? `url(#${id}c)` : undefined}>
        {l.paths.map((p, i) => (
          <path key={i} d={p.d} strokeWidth={p.w} />
        ))}
      </g>
    </svg>
  );
}

const RING = ringLines(100, SITE_RING.margin, SITE_RING.scatter, SITE_RING.spreadX);

/**
 * The home page's ring: 64 band lines scattered in 3D space that travel home. `gather` runs
 * 0 (apart) to 1 (one ring); each line lands at its own moment (`e`), inner bands first.
 */
export function Ring({ size, gather, style }: { size: number; gather: number; style?: React.CSSProperties }): JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { width: BW, height: BH, lines } = RING;
  const k = size / BW;
  return (
    <div style={{ position: 'relative', width: size, height: BH * k, perspective: size * 1.8, ...style }}>
      {lines.map((l, i) => {
        const [x, y, w, h] = l.box;
        const away = 1 - EASE(clamp01(gather / l.e));
        const id = `${uid}r${i}`;
        return (
          <svg
            key={i}
            viewBox={`${x} ${y} ${w} ${h}`}
            preserveAspectRatio="none"
            style={{
              position: 'absolute',
              overflow: 'visible',
              left: x * k,
              top: y * k,
              width: w * k,
              height: h * k,
              opacity: lerp(1, l.o0, away),
              transform:
                away === 0
                  ? undefined
                  : `translate3d(${size * l.tx * away}px, ${size * l.ty * away}px, ${size * l.tz * away}px) ` +
                    `rotateX(${l.rx * away}deg) rotateY(${l.ry * away}deg) rotateZ(${l.rz * away}deg)`,
            }}
          >
            <defs>
              <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={l.line[0]} y1={l.line[1]} x2={l.line[2]} y2={l.line[3]}>
                {l.stops.map((c, j) => (
                  <stop key={j} offset={j / (l.stops.length - 1)} stopColor={c} />
                ))}
              </linearGradient>
            </defs>
            <path d={l.d} fill="none" stroke={`url(#${id})`} strokeWidth={l.w} />
          </svg>
        );
      })}
    </div>
  );
}

/** The Ensemble mark (packages/shared brand-mark.ts), its bands drawn in by `draw`. */
export function Mark({ size, draw = 1, bands = 6 }: { size: number; draw?: number; bands?: number }): JSX.Element {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const m = brandMark(bands);
  return (
    <svg viewBox={m.viewBox} width={size} height={size} style={{ overflow: 'visible' }}>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={m.line[0]} y1={m.line[1]} x2={m.line[2]} y2={m.line[3]}>
          {m.stops.map((s, j) => (
            <stop key={j} offset={s.offset} stopColor={s.color} />
          ))}
        </linearGradient>
      </defs>
      <g fill="none" stroke={`url(#${id})`}>
        {m.bands.map((b, i) => {
          const t = EASE(clamp01((draw - (i / m.bands.length) * 0.5) / 0.5));
          return <path key={i} d={b.d} pathLength={1} strokeWidth={b.width} strokeDasharray="1 1" strokeDashoffset={1 - t} opacity={t === 0 ? 0 : 1} />;
        })}
      </g>
    </svg>
  );
}
