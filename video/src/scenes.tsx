import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Mark, Quarter, Ring } from './Arcs';
import { ramp, sceneFade } from './motion';
import { Shot } from './Shot';
import type { CameraKey, Highlight } from './Shot';
import { C, FONT, FREE_TEAM_SIZE, H, INSTALL_COMMAND, MONO, runGradient, SITE_NAME, W } from './theme';
import type { RunName } from './theme';

/** One view gives way to the next through the ground colour: out, then in (frames). */
const FADE_IN = 16;
const FADE_OUT = 18;

const ground: React.CSSProperties = { background: C.bg, color: C.ink, fontFamily: FONT, WebkitFontSmoothing: 'antialiased' };

/** Words that rise in one after another. */
function Rise({ text, frame, from, step = 3, style }: { text: string; frame: number; from: number; step?: number; style?: React.CSSProperties }): JSX.Element {
  return (
    <div style={style}>
      {text.split(' ').map((word, i) => {
        const t = ramp(frame, from + i * step, 16);
        return (
          <span key={i} style={{ display: 'inline-block', whiteSpace: 'pre', opacity: t, transform: `translateY(${(1 - t) * 26}px)` }}>
            {word + ' '}
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1 · The ring comes together; the name and the claim.
// ---------------------------------------------------------------------------
export function Intro({ total }: { total: number }): JSX.Element {
  const frame = useCurrentFrame();
  const size = 900;
  const gather = ramp(frame, 0, 78, (t) => t);
  return (
    <AbsoluteFill style={{ ...ground, opacity: sceneFade(frame, total, 0, FADE_OUT) }}>
      <Ring size={size} gather={gather} style={{ position: 'absolute', left: W - size - 40, top: (H - size) / 2, transform: `scale(${1 + frame * 0.0004})` }} />
      <div style={{ position: 'absolute', left: 120, top: 330, width: 900 }}>
        <Rise text={SITE_NAME} frame={frame} from={44} style={{ fontSize: 190, fontWeight: 600, letterSpacing: '-0.045em', lineHeight: 1 }} />
        <div style={{ width: 150 * ramp(frame, 58, 24), height: 5, borderRadius: 3, margin: '38px 0 34px', background: runGradient('ember') }} />
        <Rise
          text="AI code review that knows your tickets and your docs."
          frame={frame}
          from={62}
          step={2}
          style={{ fontSize: 50, fontWeight: 500, lineHeight: 1.2, letterSpacing: '-0.015em', width: 800 }}
        />
      </div>
    </AbsoluteFill>
  );
}

// ---------------------------------------------------------------------------
// 2–5 · One point of the product, beside the real screen that shows it.
// ---------------------------------------------------------------------------
export interface FeatureProps {
  total: number;
  step: string;
  title: string;
  sub: string;
  run: RunName;
  shot: string;
  winHeight?: number;
  camera: CameraKey[];
  highlights?: Highlight[];
}

const WIN_W = 1170;

export function Feature({ total, step, title, sub, run, shot, winHeight = 880, camera, highlights }: FeatureProps): JSX.Element {
  const frame = useCurrentFrame();
  const enter = ramp(frame, 4, 26);
  return (
    <AbsoluteFill style={{ ...ground, opacity: sceneFade(frame, total, FADE_IN, FADE_OUT) }}>
      {/* the scene's quarter, in the corner under the words */}
      <Quarter size={430} corner="bl" run={run} draw={ramp(frame, 0, 50, (t) => t)} breath={frame / 14} style={{ position: 'absolute', left: -6, bottom: -6 }} />
      <div style={{ position: 'absolute', left: 96, top: 150, width: 540 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: ramp(frame, 2, 14) }}>
          <span style={{ fontSize: 26, fontWeight: 600, letterSpacing: '0.08em', color: C.muted }}>{step}</span>
          <span style={{ width: 84 * ramp(frame, 4, 22), height: 4, borderRadius: 2, background: runGradient(run) }} />
        </div>
        <Rise text={title} frame={frame} from={8} style={{ marginTop: 30, fontSize: 76, fontWeight: 600, lineHeight: 1.04, letterSpacing: '-0.03em' }} />
        <Rise text={sub} frame={frame} from={24} step={1.5} style={{ marginTop: 30, fontSize: 32, lineHeight: 1.35, color: C.muted, width: 500 }} />
      </div>
      <div style={{ position: 'absolute', left: W - WIN_W - 70, top: (H - winHeight) / 2, perspective: 2400 }}>
        <div style={{ opacity: enter, transformOrigin: '100% 50%', transform: `translateX(${(1 - enter) * 90}px) rotateY(${(1 - enter) * -9}deg)` }}>
          <Shot name={shot} frame={frame} width={WIN_W} height={winHeight} camera={camera} highlights={highlights} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

// ---------------------------------------------------------------------------
// 6 · Three facts, as the landing's voice tiles.
// ---------------------------------------------------------------------------
const FACTS: { head: string; text: string; run: RunName; bg: string }[] = [
  { head: 'Runs on your team’s own machines.', text: 'No hosted backend. No sign-in.', run: 'dusk', bg: C.deep.dusk },
  { head: 'No bot seat.', text: 'It uses your own Claude or Codex.', run: 'meadow', bg: C.deep.meadow },
  { head: `Free for up to ${FREE_TEAM_SIZE} people.`, text: 'A licence above that.', run: 'bloom', bg: C.deep.bloom },
];

/** `hold`: the tiles stay to the last frame (the cut that ends here and does not loop). */
export function Facts({ total, hold = false }: { total: number; hold?: boolean }): JSX.Element {
  const frame = useCurrentFrame();
  const gap = 16;
  const tileW = (W - 2 * 96 - 2 * gap) / 3;
  return (
    <AbsoluteFill style={{ ...ground, opacity: sceneFade(frame, total, FADE_IN, hold ? 0 : FADE_OUT) }}>
      <div style={{ position: 'absolute', left: 96, top: 250, display: 'flex', gap }}>
        {FACTS.map((f, i) => {
          const t = ramp(frame, 4 + i * 9, 24);
          return (
            <div
              key={f.head}
              style={{
                position: 'relative',
                overflow: 'hidden',
                width: tileW,
                height: 580,
                borderRadius: 22,
                background: f.bg,
                padding: 48,
                boxSizing: 'border-box',
                opacity: t,
                transform: `translateY(${(1 - t) * 60}px)`,
              }}
            >
              <div style={{ fontSize: 56, fontWeight: 600, lineHeight: 1.08, letterSpacing: '-0.025em' }}>{f.head}</div>
              <div style={{ marginTop: 22, fontSize: 30, lineHeight: 1.35, color: C.muted }}>{f.text}</div>
              <Quarter size={300} corner="br" run={f.run} draw={ramp(frame, 12 + i * 9, 40, (x) => x)} breath={frame / 12 - i} style={{ position: 'absolute', right: -4, bottom: -4 }} />
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

// ---------------------------------------------------------------------------
// 7 · The mark, the name, the command.
// ---------------------------------------------------------------------------
export function Close({ total }: { total: number }): JSX.Element {
  const frame = useCurrentFrame();
  const typed = INSTALL_COMMAND.slice(0, Math.round(INSTALL_COMMAND.length * ramp(frame, 40, 30, (t) => t)));
  const caret = frame > 36 && Math.floor(frame / 12) % 2 === 0;
  const pill = ramp(frame, 30, 18);
  return (
    <AbsoluteFill style={{ ...ground, opacity: sceneFade(frame, total, FADE_IN, 0), alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 34 }}>
        <Mark size={170} draw={ramp(frame, 4, 40, (t) => t)} />
        <Rise text={SITE_NAME} frame={frame} from={14} style={{ fontSize: 170, fontWeight: 600, letterSpacing: '-0.045em', lineHeight: 1 }} />
      </div>
      <div
        style={{
          marginTop: 70,
          padding: '26px 44px',
          borderRadius: 16,
          background: C.surface,
          boxShadow: `0 0 0 1px ${C.line}`,
          fontFamily: MONO,
          fontSize: 46,
          opacity: pill,
          transform: `translateY(${(1 - pill) * 24}px)`,
          minWidth: 620,
          boxSizing: 'border-box',
        }}
      >
        <span style={{ color: C.muted }}>$ </span>
        {typed}
        <span style={{ opacity: caret ? 1 : 0, color: '#fe9c00' }}>▍</span>
      </div>
      <div style={{ marginTop: 40, fontSize: 34, color: C.muted, opacity: ramp(frame, 76, 18) }}>ensemble.ac</div>
    </AbsoluteFill>
  );
}
