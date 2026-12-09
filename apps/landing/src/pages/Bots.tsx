import { useSeo } from '../lib/seo';
import { seoFor } from '../lib/routes';
import { useReveal } from '../components/board/useReveal';
import { BotsWorth } from './Reporting';
import { HowWeMeasureSection } from './HowWeMeasure';

// ---------------------------------------------------------------------------
// Review bots (/bots): what the comments of CodeRabbit, Copilot and the other review bots
// are worth to the team, then the two models behind those numbers (How we measure, at
// #how-we-measure, where /how-we-measure and /how-it-works land).
//
// Both halves were sections of "Everything else" (2026-11); they are one page because they
// answer one question, "is this bot worth its seat?", and a page about that can be found.
// Each half keeps its own page-scoped root (`.lb.rep`, `.lb.hwm`), so its CSS applies
// unchanged; the first one's heading is the page's one h1.
// ---------------------------------------------------------------------------

export default function Bots(): JSX.Element {
  useSeo(seoFor('/bots'));
  const ref = useReveal<HTMLDivElement>();
  return (
    <>
      <div className="lb rep" ref={ref}>
        <BotsWorth />
      </div>
      <HowWeMeasureSection />
    </>
  );
}
