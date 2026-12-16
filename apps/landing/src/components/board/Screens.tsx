import { useEffect, useRef, useState } from 'react';
import { SITE_NAME } from '../../lib/site';

// ---------------------------------------------------------------------------
// INSIDE THE APP: a short tour video and three screenshots of the product, one shown at a time, on the home page
// straight after the hero. A team lead wants to see the thing before reading how it works.
//
// ⚠ THESE ARE THE ONLY SCREENSHOTS ON THE SITE, AND THEY ARE REAL: `SHOT_SET=home node
// scripts/capture-shots.mjs` photographs the running app on the seeded `acme/*` demo stack
// (`pnpm demo`), never real GitHub data. The band says so in words. When a screen here
// changes in the app, run that capture again in the same commit; a stale picture is a false
// one. Everywhere else, pictures of the app stay clickable HTML mocks (components/mock/).
//
// THE TABS NEED NO SCRIPT. Visually hidden radio inputs (the tour's, then one per screen) pick the picture; their labels
// are the tabs and `:checked` shows the matching figure (pages/home.css § screens), so the
// prerendered page works before React loads and arrow keys move between the tabs.
//
// ⚠ ONLY THE PICTURE ON SHOW IS FETCHED, and that takes script: a browser fetches a hidden
// `loading="lazy"` image all the same (measured: all three, 1.6 MB, at page load). So each
// picture is drawn when its tab is first picked (`seen`). Without script all three are in
// the HTML, inside <noscript>.
//
// THE TOUR is the FIRST entry of the same list, above 960px: a short silent video in the
// picture's place (Film, below), made from real screenshots of the same demo stack
// (`video/`, its landing cut: `pnpm render:landing` there writes public/media/). Its tab
// has no screenshot, so no screen's picture is in the page until its tab is picked.
//
// ⚠ AT 960px AND UNDER THERE IS NO TOUR: its text is too small to read there. The CSS hides
// its tab and figure, and shows "Every pull request" while the tour's input is the checked
// one (pages/home.css), so the page is right before script runs and without it. With script,
// the first screen's input is then checked for real. A phone fetches nothing of the video
// (no poster attribute in the HTML; the file loads on first play), and it still gets its
// first picture from the HTML: until that tab is picked the first figure holds a picture
// with the PHONE source only (`only-phone`), which a wide screen does not fetch.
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
      'What the ticket delivers, in a few plain sentences. Then how many of its acceptance criteria are met, and each one marked met, partly met, not met, or can’t tell, with the reason.',
    alt: `A pull request’s Ticket tab in ${SITE_NAME}: the Jira story PLAT-292, a short summary of what it delivers, one tick for the criteria as a whole, 2 of 3 criteria met and 1 confirmed by hand, with two acceptance criteria marked met and a third the code cannot show, marked “Confirmed by hand”, with the reason, Withdraw and Ask how to test.`,
  },
  {
    id: 'review',
    tab: 'The review',
    caption:
      'One pull request’s review: the verdict and what is left, then every finding and thread in one list, as blocker, to fix, your call or done.',
    alt: `A pull request’s AI Review tab in ${SITE_NAME}: Request changes, with 1 blocker, 11 to fix and 6 for you to decide, the review’s summary, and the list of findings, reviewer threads and SonarCloud issues in groups.`,
  },
];

/** A 1 × 1 transparent picture: what `only-phone` gives a wide screen, which hides it. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

/** `only`: 'phone' is the phone picture alone (a wide screen fetches nothing); 'wide' is the
 *  whole picture, hidden at 960px and under, for <noscript> beside an `only-phone` one. */
function Shot({ s, only }: { s: Screen; only?: 'phone' | 'wide' }): JSX.Element {
  return (
    <picture className={only && `only-${only}`}>
      <source media="(max-width: 960px)" srcSet={`/shots/home-${s.id}-phone.png`} {...PHONE} />
      <img src={only === 'phone' ? BLANK : `/shots/home-${s.id}.png`} alt={s.alt} loading="lazy" decoding="async" {...WIDE} />
    </picture>
  );
}

const POSTER = '/media/ensemble-tour-poster.jpg';

/** The render's size (video/src/theme.ts W × H). */
const FILM = { width: 1920, height: 1080 };

const TOUR = {
  tab: 'The tour',
  caption: 'A short tour: the review, the ticket check, a fix, then every open pull request. No sound.',
  label: `A short silent tour of ${SITE_NAME} on demo data: one pull request’s review, the ticket check, a fix made in a sandbox, then the open pull requests.`,
};

/**
 * The tour, the list's first entry. Without script it is a plain video with the browser's
 * controls, not started. With script, and when the reader has not asked for reduced motion,
 * it plays ONCE (muted), only while it is on show and on screen, and stops on its last
 * frame; one button pauses it, and plays it again once it has ended. ⚠ It never loops: a
 * reader who has seen it is not shown it again unasked. Reduced motion keeps the browser's
 * controls: it plays when the reader starts it.
 */
function Film(): JSX.Element {
  const video = useRef<HTMLVideoElement>(null);
  /** The script runs the playback (so the page draws its own button). */
  const [auto, setAuto] = useState(false);
  /** The reader pressed Pause. */
  const [paused, setPaused] = useState(false);
  /** It played to the end. */
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v || typeof IntersectionObserver === 'undefined') return;
    // The browser's own controls paint over the CSS background, so a wide screen gets the
    // poster as an attribute too (the same file; a narrow screen still fetches nothing).
    if (window.matchMedia('(min-width: 961px)').matches) v.poster = POSTER;
    if (!window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
    setAuto(true);
    // Not on show (another tab picked, or a narrow screen), it does not intersect: it
    // never loads there, and it pauses when the reader picks a screenshot.
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !paused && !ended) v.play().catch(() => undefined);
        else v.pause();
      },
      { threshold: 0.4 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [paused, ended]);
  const press = (): void => {
    if (!ended) return setPaused((was) => !was);
    // again, from the start (the effect above plays it)
    if (video.current) video.current.currentTime = 0;
    setPaused(false);
    setEnded(false);
  };
  return (
    <figure className="screen screen-tour">
      <video
        ref={video}
        muted
        playsInline
        preload="none"
        controls={!auto}
        aria-label={TOUR.label}
        onEnded={() => setEnded(true)}
        {...FILM}
      >
        <source src="/media/ensemble-tour.mp4" type="video/mp4" />
      </video>
      <figcaption>
        {TOUR.caption}
        {auto && (
          <button type="button" onClick={press}>
            {ended ? 'Play again' : paused ? 'Play' : 'Pause'}
          </button>
        )}
      </figcaption>
    </figure>
  );
}

export function Screens(): JSX.Element {
  /** The screens whose picture is in the page: each one picked. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const see = (id: string): void => setSeen((was) => (was.has(id) ? was : new Set(was).add(id)));
  const view = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const checked = (): HTMLInputElement | null | undefined => view.current?.querySelector<HTMLInputElement>('input:checked');
    // A narrow screen has no tour: check the first screen for real (the CSS already shows it).
    if (checked()?.value === 'tour' && window.matchMedia('(max-width: 960px)').matches) {
      const first = view.current?.querySelector<HTMLInputElement>(`#screen-${SCREENS[0]!.id}`);
      if (first) first.checked = true;
    }
    // A browser can restore the picked tab (Back, reload) before React knows of it.
    const picked = checked();
    if (picked) see(picked.value);
  }, []);
  return (
    <section id="screens" className="section chapter screens" aria-labelledby="screens-h">
      <div className="chap minor rise">
        <h2 id="screens-h">Inside the app</h2>
        <p>{SITE_NAME} running on demo data. The Acme team in it is made up.</p>
      </div>
      <div className="screens-view rise" role="radiogroup" aria-label="What to show" ref={view}>
        <input type="radio" name="screen" id="screen-tour" value="tour" className="vh" defaultChecked />
        {SCREENS.map((s) => (
          <input key={s.id} type="radio" name="screen" id={`screen-${s.id}`} value={s.id} className="vh" onChange={() => see(s.id)} />
        ))}
        <div className="screens-tabs">
          <label htmlFor="screen-tour">{TOUR.tab}</label>
          {SCREENS.map((s) => (
            <label key={s.id} htmlFor={`screen-${s.id}`}>
              {s.tab}
            </label>
          ))}
        </div>
        <Film />
        {SCREENS.map((s, i) => (
          <figure key={s.id} className={`screen screen-${s.id}`}>
            {seen.has(s.id) ? (
              <Shot s={s} />
            ) : (
              <>
                {/* the first screen is what a narrow screen opens on */}
                {i === 0 && <Shot s={s} only="phone" />}
                <noscript>
                  <Shot s={s} only={i === 0 ? 'wide' : undefined} />
                </noscript>
              </>
            )}
            <figcaption>{s.caption}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
