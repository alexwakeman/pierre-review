import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { useReveal } from '../components/board/useReveal';
import { Hero } from '../components/board/Hero';
import { Screens } from '../components/board/Screens';
import { BotsSection, EnsembleSection, HowItWorks } from '../components/board/HomeSections';
import { InUse } from '../components/board/InUse';
import { WhyEnsemble } from '../components/board/WhyEnsemble';
import { Close } from '../components/board/Close';
import { Faq } from '../components/board/Faq';
import { Scene, type SceneTiming } from '../components/arcs/Scene';
import { Ring } from '../components/arcs/Ring';
import './home.css';

// ---------------------------------------------------------------------------
// The home page, in the board design (src/board.css), written for a TEAM LEAD: the claim,
// three screenshots of the app (Screens), then the three things the product is — ensemble review (each teammate's own agent, GitHub
// as the source of truth), build (ticket to pull request) and dependency automation — each
// ending on a link to its own page. Between review and build: who uses it today (InUse) and
// the answers to what a lead asks about a tool that runs on people's own machines
// (WhyEnsemble). Before the close, the six questions (Faq): the page's FAQ structured data
// (lib/structured-data.ts) describes them, so they have to be on the page. The dashboard,
// reporting and the review bots have pages of their own (/dashboard, /reporting, /bots).
//
// useReveal puts `js-rise` on the root from an effect and reveals each `.rise`
// element as it scrolls in. Without JS, or with reduced motion, nothing is hidden,
// so the prerendered HTML shows every word.
// ---------------------------------------------------------------------------

// THE TWO SCENES (components/arcs/Scene.tsx): a picture pinned full width while the
// page scrolls over it. Timing in vh of scroll once the scene reaches the top.
//   RING     after the hero and the screenshots: it scrolls in whole,
//            then its lines travel through 3D space into one disc (0 → 80, the rim
//            last) as it brightens (0 → 40); "Review as an ensemble" enters at
//            runway − 100 = 55 and the ring dims behind it (55 → 115). RING OUT,
//            below, plays it in reverse with the same numbers.
//   RING OUT after "Dependency updates, handled": the first ring in REVERSE (Scene
//            `reverse`). It scrolls in whole, then its lines fly apart (0 → 80) as it
//            brightens (0 → 40); the close enters at runway − 100 = 55 and it dims
//            (55 → 115).
// ⚠ The runway is scroll with nothing to read. It was 185 (the next section entered at 85);
// keep it short: a reader should not scroll most of a screen before the next words.
const RING_SCENE: SceneTiming = { gather: 80, fadeIn: 40, runway: 155, outStart: 55, outEnd: 115 };
const RING_OUT_SCENE: SceneTiming = { gather: 80, fadeIn: 40, runway: 155, outStart: 55, outEnd: 115 };

export default function Home(): JSX.Element {
  useSeo(seoFor('/'));
  const ref = useReveal<HTMLDivElement>();
  return (
    <div className="lb home" ref={ref}>
      <Hero />
      <Screens />
      <Scene
        className="scene-ring"
        timing={RING_SCENE}
        art={<Ring label="The lines of banded quarter-circles, scattered in space, coming together as one ring" />}
        after={<EnsembleSection />}
      />
      <InUse />
      <WhyEnsemble />
      <HowItWorks />
      <BotsSection />
      <Faq />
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
