import { useEffect, useRef, useState } from 'react';
import { SITE_NAME } from '../../lib/site';

// ---------------------------------------------------------------------------
// INSIDE THE APP: three screenshots of the product, one shown at a time, on the home page
// straight after the hero. A team lead wants to see the thing before reading how it works.
//
// ⚠ THESE ARE THE ONLY SCREENSHOTS ON THE SITE, AND THEY ARE REAL: `SHOT_SET=home node
// scripts/capture-shots.mjs` photographs the running app on the seeded `acme/*` demo stack
// (`pnpm demo`), never real GitHub data. The band says so in words. When a screen here
// changes in the app, run that capture again in the same commit; a stale picture is a false
// one. Everywhere else, pictures of the app stay clickable HTML mocks (components/mock/).
//
// THE TABS NEED NO SCRIPT. Three visually hidden radio inputs pick the picture; their labels
// are the tabs and `:checked` shows the matching figure (pages/home.css § screens), so the
// prerendered page works before React loads and arrow keys move between the tabs.
//
// ⚠ ONLY THE PICTURE ON SHOW IS FETCHED, and that takes script: a browser fetches a hidden
// `loading="lazy"` image all the same (measured: all three, 1.6 MB, at page load). So the
// first picture is in the page and each other one is drawn when its tab is first picked
// (`seen`). Without script all three are in the HTML, inside <noscript>.
//
// TWO SIZES PER SCREEN: the wide window above 960px, the phone layout below, where the wide
// one would be too small to read. Width and height are the capture's own (HOME_WIDE and
// HOME_PHONE in scripts/capture-shots.mjs, at 2x): change them together.
// ---------------------------------------------------------------------------

const WIDE = { width: 2880, height: 1800 };
const PHONE = { width: 860, height: 1440 };

interface Screen {
  /** The file stem (`/shots/home-<id>.png`, `-phone.png`) and the input's id. */
  id: 'open' | 'ticket' | 'review';
  tab: string;
  /** One sentence: what to look at. It must hold for BOTH pictures: the phone one shows less
   *  (no review / CI / threads columns), and the verdict words are the app's own. */
  caption: string;
  alt: string;
}

const SCREENS: Screen[] = [
  {
    id: 'open',
    tab: 'Every pull request',
    caption:
      'Every open pull request across your repositories, grouped by ticket, each with its state and how many of the ticket’s criteria it meets.',
    alt: `${SITE_NAME}’s Open pull requests screen: 37 open pull requests grouped by ticket, each with its review, CI, threads, AI review and a criteria count, and one selected to show that it is ready to merge.`,
  },
  {
    id: 'ticket',
    tab: 'The ticket check',
    caption:
      'Each of the ticket’s acceptance criteria, marked met, partly met, not met, or can’t tell from the code, with the reason.',
    alt: `A pull request’s Ticket tab in ${SITE_NAME}: the Jira story PLAT-292 with two acceptance criteria marked met and a third marked “Can’t tell from the code”, with the reason.`,
  },
  {
    id: 'review',
    tab: 'The review',
    caption:
      'One pull request’s review: a summary, then every review thread judged as still to fix, addressed, or not holding up.',
    alt: `A pull request’s AI Review tab in ${SITE_NAME}: a summary of what the last push fixed, then the review threads, counted as 6 still to fix, 6 addressed and 3 that don’t hold up.`,
  },
];

function Shot({ s }: { s: Screen }): JSX.Element {
  return (
    <picture>
      <source media="(max-width: 960px)" srcSet={`/shots/home-${s.id}-phone.png`} {...PHONE} />
      <img src={`/shots/home-${s.id}.png`} alt={s.alt} loading="lazy" decoding="async" {...WIDE} />
    </picture>
  );
}

export function Screens(): JSX.Element {
  /** The screens whose picture is in the page: the first, then each one picked. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set([SCREENS[0]!.id]));
  const see = (id: string): void => setSeen((was) => (was.has(id) ? was : new Set(was).add(id)));
  const view = useRef<HTMLDivElement>(null);
  // A browser can restore the picked tab (Back, reload) before React knows of it.
  useEffect(() => {
    const picked = view.current?.querySelector<HTMLInputElement>('input:checked');
    if (picked) see(picked.value);
  }, []);
  return (
    <section id="screens" className="section chapter screens" aria-labelledby="screens-h">
      <div className="chap minor rise">
        <h2 id="screens-h">Inside the app</h2>
        <p>Three screens from {SITE_NAME}, running on demo data. The Acme team in them is made up.</p>
      </div>
      <div className="screens-view rise" role="radiogroup" aria-label="Which screen to show" ref={view}>
        {SCREENS.map((s, i) => (
          <input
            key={s.id}
            type="radio"
            name="screen"
            id={`screen-${s.id}`}
            value={s.id}
            className="vh"
            defaultChecked={i === 0}
            onChange={() => see(s.id)}
          />
        ))}
        <div className="screens-tabs">
          {SCREENS.map((s) => (
            <label key={s.id} htmlFor={`screen-${s.id}`}>
              {s.tab}
            </label>
          ))}
        </div>
        {SCREENS.map((s) => (
          <figure key={s.id} className={`screen screen-${s.id}`}>
            {seen.has(s.id) ? (
              <Shot s={s} />
            ) : (
              <noscript>
                <Shot s={s} />
              </noscript>
            )}
            <figcaption>{s.caption}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
