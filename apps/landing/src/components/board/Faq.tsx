import { QUESTIONS } from '../../lib/faq';

// "Questions": six tiles, every answer in the page. The words live in lib/faq.ts (the home
// page's FAQPage structured data reads the same list, which is why the home page must show
// them: a search engine ignores FAQ markup whose answers are not on the page).
//
// On the home page and the pull request dashboard (`.lb.home`, pages/home.css § questions),
// and on the pricing page (`layout="pricing"`: that page's own tiles, pages/pricing.css),
// where "what does it cost" and "does my code leave my machine" are asked before buying.

export function Faq({ layout = 'home' }: { layout?: 'home' | 'pricing' } = {}): JSX.Element {
  if (layout === 'pricing') {
    return (
      <section className="section board p-facts" aria-labelledby="faq-h">
        <div className="tile rise p-wide">
          <h2 id="faq-h">Questions</h2>
        </div>
        {QUESTIONS.map((item) => (
          <div key={item.q} className="tile rise">
            <h3 className="p-card-h">{item.q}</h3>
            <p>{item.a}</p>
          </div>
        ))}
      </section>
    );
  }
  return (
    <section className="section chapter" aria-labelledby="faq-h">
      <div className="chap minor rise">
        <h2 id="faq-h">Questions</h2>
      </div>
      <div className="board faq">
        {QUESTIONS.map((item) => (
          <div key={item.q} className="tile rise">
            <h3>{item.q}</h3>
            <p>{item.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
