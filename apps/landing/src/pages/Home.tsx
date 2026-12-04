import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { useReveal } from '../components/board/useReveal';
import { Hero } from '../components/board/Hero';
import { BotsSection, EnsembleSection, HowItWorks } from '../components/board/HomeSections';
import { Close } from '../components/board/Close';
import { Scene, type SceneTiming } from '../components/arcs/Scene';
import { Ring } from '../components/arcs/Ring';
import './home.css';

// ---------------------------------------------------------------------------
// The home page, in the board design (src/board.css): the claim, then the three things
// the product is — ensemble review (each teammate's own agent, GitHub as the source of
// truth), build (ticket to pull request) and dependency automation — each ending on a
// link to its own page. Everything else lives on /everything-else.
//
// useReveal puts `js-rise` on the root from an effect and reveals each `.rise`
// element as it scrolls in. Without JS, or with reduced motion, nothing is hidden,
// so the prerendered HTML shows every word.
// ---------------------------------------------------------------------------

// THE TWO SCENES (components/arcs/Scene.tsx): a picture pinned full width while the
// page scrolls over it. Timing in vh of scroll once the scene reaches the top.
//   RING     after the hero (which has its own picture, Hero.tsx): it scrolls in whole,
//            then its lines travel through 3D space into one disc (0 → 120, the rim
//            last) as it brightens (0 → 60); "Review as an ensemble" enters at
//            runway − 100 = 85 and the ring dims behind it (85 → 145). RING OUT,
//            below, plays it in reverse with the same numbers.
//   RING OUT after "Dependency updates, handled": the first ring in REVERSE (Scene
//            `reverse`). It scrolls in whole, then its lines fly apart (0 → 120) as it
//            brightens (0 → 60); the close enters at runway − 100 = 85 and it dims
//            (85 → 145).
const RING_SCENE: SceneTiming = { gather: 120, fadeIn: 60, runway: 185, outStart: 85, outEnd: 145 };
const RING_OUT_SCENE: SceneTiming = { gather: 120, fadeIn: 60, runway: 185, outStart: 85, outEnd: 145 };

export default function Home(): JSX.Element {
  useSeo(seoFor('/'));
  const ref = useReveal<HTMLDivElement>();
  return (
    <div className="lb home" ref={ref}>
      <Hero />
      <Scene
        className="scene-ring"
        timing={RING_SCENE}
        art={<Ring label="The lines of banded quarter-circles, scattered in space, coming together as one ring" />}
        after={<EnsembleSection />}
      />
      <HowItWorks />
      <BotsSection />
      <Scene
        className="scene-ring-out"
        reverse
        timing={RING_OUT_SCENE}
        art={<Ring label="The same ring of banded quarter-circles, its lines coming apart" />}
        after={<Close />}
      />
    </div>
  );
}
