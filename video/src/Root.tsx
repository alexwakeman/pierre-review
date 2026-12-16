import { AbsoluteFill, Composition, Series } from 'remotion';
import { Close, Facts, Feature, Intro } from './scenes';
import type { FeatureProps } from './scenes';
import { C, FPS, H, W } from './theme';

// THE CUT. One entry per scene; `d` is its length in frames (30 a second). The words are
// the landing hero's own (apps/landing/src/components/board/Hero.tsx): change both together.
// Camera keys are in the still's CSS px; highlight names are the boxes capture.mjs records.
const FULL = 1170 / 1012; // a pane still at the window's full width

// ⚠ THE PACE. The scenes below are timed at a first, brisk pace; PACE stretches every length,
// camera key and highlight by one factor, so a viewer has time to read each view before the
// camera moves on. Slower is safer than faster: the app's text is small.
const PACE = 1.6;
const paced = (f: number): number => Math.round(f * PACE);

type Scene = Omit<FeatureProps, 'total'> & { d: number };

const BRISK: Scene[] = [
  {
    d: 215,
    step: '01',
    title: 'Reviews every pull request.',
    sub: 'Claude and Codex review each new commit separately, once across your team.',
    run: 'dusk',
    shot: 'review',
    // The verdict band first, then the queue: one row per issue, beside the open item.
    camera: [
      { f: 0, cx: 506, cy: 380, z: FULL },
      { f: 96, cx: 506, cy: 380, z: FULL },
      { f: 136, cx: 480, cy: 890, z: 1.25 },
      { f: 215, cx: 480, cy: 890, z: 1.25 },
    ],
    highlights: [
      { box: 'tab', from: 16, to: 50 },
      { box: 'verdict', from: 54, to: 96, pad: 4 },
      { box: 'blocker', from: 140, to: 208, pad: 2 },
      { box: 'same', from: 160, to: 208, pad: 2 },
    ],
  },
  {
    d: 170,
    step: '02',
    title: 'Checks against the ticket.',
    sub: 'Does the change do what the story asked, and nothing it didn’t?',
    run: 'meadow',
    shot: 'ticket',
    camera: [
      { f: 0, cx: 506, cy: 380, z: FULL },
      { f: 38, cx: 506, cy: 380, z: FULL },
      { f: 80, cx: 506, cy: 560, z: 1.2 },
    ],
    // What the story delivers, the state line (one mark, the overall verdict), then each criterion against the code.
    highlights: [
      { box: 'tab', from: 12, to: 40 },
      { box: 'summary', from: 42, to: 78, pad: 4 },
      { box: 'state', from: 58, to: 78 },
      { box: 'ac1', from: 84, to: 162 },
      { box: 'ac2', from: 98, to: 162 },
      { box: 'ac3', from: 112, to: 162 },
    ],
  },
  {
    d: 170,
    step: '03',
    title: 'Fixes what it finds.',
    sub: 'AI Fix writes the fix in a sandbox; you push it.',
    run: 'bloom',
    shot: 'fix',
    camera: [
      { f: 0, cx: 506, cy: 380, z: FULL },
      { f: 38, cx: 506, cy: 380, z: FULL },
      { f: 80, cx: 506, cy: 600, z: 1.2 },
    ],
    // The step bar, then the receipt: what it fixed, and the diff it wrote.
    highlights: [
      { box: 'tab', from: 12, to: 40 },
      { box: 'steps', from: 42, to: 78, pad: 3 },
      { box: 'headline', from: 84, to: 162, pad: 4 },
      { box: 'fixed', from: 98, to: 162, pad: 2 },
      { box: 'note', from: 112, to: 162, pad: 4 },
    ],
  },
  {
    d: 165,
    step: '04',
    title: 'Every open pull request, in one place.',
    sub: 'Grouped by ticket. See what can land.',
    run: 'dawn',
    shot: 'open',
    winHeight: 658,
    camera: [
      { f: 0, cx: 640, cy: 360, z: 1170 / 1280 },
      { f: 60, cx: 640, cy: 360, z: 1170 / 1280 },
      { f: 104, cx: 780, cy: 430, z: 1.15 },
    ],
    highlights: [
      { box: 'row', from: 24, to: 64, pad: 2 },
      { box: 'land', from: 106, to: 158 },
      { box: 'threads', from: 118, to: 158 },
    ],
  },
];

const FEATURES: Scene[] = BRISK.map((s) => ({
  ...s,
  d: paced(s.d),
  camera: s.camera.map((k) => ({ ...k, f: paced(k.f) })),
  highlights: s.highlights?.map((h) => ({ ...h, from: paced(h.from), to: paced(h.to) })),
}));

const INTRO = 140;
const FACTS = 170;
const CLOSE = 150;
const TOTAL = INTRO + FEATURES.reduce((n, f) => n + f.d, 0) + FACTS + CLOSE;

/** The scenes in order. `full` adds the intro and the close: the cut that stands alone. */
function Cut({ full }: { full: boolean }): JSX.Element {
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <Series>
        {full && (
          <Series.Sequence durationInFrames={INTRO}>
            <Intro total={INTRO} />
          </Series.Sequence>
        )}
        {FEATURES.map(({ d, ...f }) => (
          <Series.Sequence key={f.step} durationInFrames={d}>
            <Feature total={d} {...f} />
          </Series.Sequence>
        ))}
        <Series.Sequence durationInFrames={FACTS}>
          <Facts total={FACTS} hold={!full} />
        </Series.Sequence>
        {full && (
          <Series.Sequence durationInFrames={CLOSE}>
            <Close total={CLOSE} />
          </Series.Sequence>
        )}
      </Series>
    </AbsoluteFill>
  );
}

// TWO CUTS FROM ONE SOURCE:
//   EnsembleIntro    the whole video, for social posts: it has to stand alone.
//   EnsembleLanding  the product scenes and the facts only, for the home page's "Inside the
//                    app" band, where the hero above has already said the name and the claim.
//                    It plays ONCE and stops: it ends on the three facts, held, so the
//                    last frame the page is left showing says something.
export function Root(): JSX.Element {
  return (
    <>
      <Composition id="EnsembleIntro" component={Cut} defaultProps={{ full: true }} durationInFrames={TOTAL} fps={FPS} width={W} height={H} />
      <Composition
        id="EnsembleLanding"
        component={Cut}
        defaultProps={{ full: false }}
        durationInFrames={TOTAL - INTRO - CLOSE}
        fps={FPS}
        width={W}
        height={H}
      />
    </>
  );
}
