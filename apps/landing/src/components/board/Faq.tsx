import { FREE_TEAM_SIZE } from '../../lib/site';
import { LOWEST_PRICE_GBP, formatGbp } from '../../lib/licence';

// "Questions": six tiles, every answer in the page.
// ⚠ The cost answer carries the licence: free up to FREE_TEAM_SIZE people, a price above
// that (lib/licence.ts). It said "Nothing from us", which is untrue for a larger team.
// ⚠ Posting follows AUTO REVIEW, which is off per workspace until switched on; auto-posting
// itself is on by default (docs/CLAUDE-REVIEW.md § Auto-posting).

const QUESTIONS: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'Does my code leave my machine?',
    a: 'Only to your own AI provider, as when you use it yourself.',
  },
  {
    q: 'Can I keep my review bots?',
    a: 'Yes. Ensemble reads them, scores them and shows what they cost.',
  },
  {
    q: 'Do I need to install Claude or Codex?',
    a: 'No. Ensemble sets them up. You only sign in.',
  },
  {
    q: 'What does it cost?',
    a: `Free for up to ${FREE_TEAM_SIZE} people; from ${formatGbp(LOWEST_PRICE_GBP)} a year for a larger team. Reviews run on the Claude or ChatGPT plan you already have, or an Anthropic API key, and Ensemble shows what each run used.`,
  },
  {
    q: 'Will it post to GitHub for me?',
    a: 'Yes, once you switch on auto review for a workspace. It posts one review per pull request.',
  },
  {
    q: 'GitHub Enterprise?',
    a: 'Enterprise Cloud on github.com, yes. Self-hosted Enterprise Server, not yet.',
  },
];

export function Faq(): JSX.Element {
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
