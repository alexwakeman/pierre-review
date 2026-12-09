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
// THE TOUR (Film, below) is a short silent video above the three screens, made from real
// screenshots of the same demo stack (`video/`, its landing cut: `pnpm render:landing` there
// writes public/media/). Wide screens only: under 961px its text is too small to read, so
// the CSS hides it and nothing of it is fetched (no poster attribute; the poster is a CSS
// background inside the wide media query, and the file loads on first play). The screens
// stay: a reader can study a still, and a phone gets those.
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

const POSTER = '/media/ensemble-tour-poster.jpg';

/** The render's size (video/src/theme.ts W × H). */
const FILM = { width: 1920, height: 1080 };

/**
 * The tour. Without script it is a plain video with the browser's controls, not started.
 * With script, and when the reader has not asked for reduced motion, it plays (muted, on a
 * loop) only while it is on screen, and one button pauses it. Reduced motion keeps the
 * browser's controls: it plays when the reader starts it.
 */
function Film(): JSX.Element {
  const video = useRef<HTMLVideoElement>(null);
  /** The script runs the playback (so the page draws its own Pause button). */
  const [auto, setAuto] = useState(false);
  /** The reader pressed Pause. */
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v || typeof IntersectionObserver === 'undefined') return;
    // The browser's own controls paint over the CSS background, so a wide screen gets the
    // poster as an attribute too (the same file; a narrow screen still fetches nothing).
    if (window.matchMedia('(min-width: 961px)').matches) v.poster = POSTER;
    if (!window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
    setAuto(true);
    // Hidden by the CSS (a narrow screen), it never intersects, so it never loads or plays.
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !paused) v.play().catch(() => undefined);
        else v.pause();
      },
      { threshold: 0.4 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [paused]);
  return (
    <figure className="screens-film rise">
      <video
        ref={video}
        muted
        loop
        playsInline
        preload="none"
        controls={!auto}
        aria-label={`A short silent tour of ${SITE_NAME} on demo data: one pull request’s review, the ticket check, a fix made in a sandbox, then the open pull requests.`}
        {...FILM}
      >
        <source src="/media/ensemble-tour.mp4" type="video/mp4" />
      </video>
      <figcaption>
        <span>A short tour: the review, the ticket check, a fix, then every open pull request. No sound.</span>
        {auto && (
          <button type="button" className="btn alt" aria-pressed={paused} onClick={() => setPaused((was) => !was)}>
            {paused ? 'Play' : 'Pause'}
          </button>
        )}
      </figcaption>
    </figure>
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
      <Film />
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
