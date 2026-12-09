# The Ensemble intro video

A 38-second, 1920×1080 intro for social posts, and a 28-second cut of it for the landing page, built with
[Remotion](https://www.remotion.dev/) (React, rendered frame by frame). **A first pass: no sound yet.**

It is **not a pnpm workspace** (Remotion stays out of the main lockfile and CI). It has its own
`pnpm-lock.yaml`.

## What it shows

| Scene | Words (the landing hero's own) | Picture |
|---|---|---|
| Intro | Ensemble. Automated code review that knows your tickets and your docs. | the home page's ring, its 64 band lines coming together |
| 01 | Reviews every pull request. | PR #113, AI Review: summary, threads, findings |
| 02 | Checks against the ticket. | PR #113, Ticket: the three acceptance criteria |
| 03 | Fixes what it finds. | PR #114, AI Fix: the sandbox session |
| 04 | Every open pull request, in one place. | Open pull requests, one row selected |
| Facts | Own machines · No bot seat · Free for up to 3 people | three voice tiles |
| Close | `npx ensemble-review` · ensemble.ac | the mark |

**Every product picture is a real screenshot** of the demo stack (`pnpm demo`: the fictional
acme/* data). Nothing is generated or redrawn. The outlines sit on rectangles read from the page.

**The house style is imported, not copied**: the Albert Sans files, the arc geometry and colour
runs (`apps/landing/src/components/arcs/geometry.ts`), the mark
(`packages/shared/src/brand-mark.ts`) and the name, command and free team size
(`apps/landing/src/lib/site.ts`). The ground and ink colours in `src/theme.ts` mirror `board.css`.

## Commands

```bash
# once
cd video && pnpm install --ignore-workspace

# retake the stills (repository root; `pnpm demo` running in another terminal)
node video/capture.mjs

# edit with a live preview
cd video && pnpm studio

# render out/ensemble-intro.mp4 and out/poster.png (the whole video, for social posts)
cd video && pnpm render

# render the landing cut into apps/landing/public/media/ (what the home page plays)
cd video && pnpm render:landing
```

**Two cuts from one source** (`src/Root.tsx`): `EnsembleIntro` is the whole video and stands alone.
`EnsembleLanding` drops the intro and the close, because the home page's hero has already said the
name and the claim; it loops in the "Inside the app" band
([apps/landing/README.md](../apps/landing/README.md) § The tour video).

`CHROMIUM_PATH` names the browser for `capture.mjs` (a Chromium) and for `render.mjs`
(a chrome-headless-shell). Without it Playwright and Remotion use their own downloads.

## Files

- `capture.mjs` takes the stills into `public/shots/` and writes `shots.json` (sizes and the
  highlight rectangles). The stills are committed so a render needs no demo stack.
- `src/Root.tsx` is **the cut**: scene order, lengths, words, camera moves, highlights.
- `src/scenes.tsx` the scene layouts · `src/Shot.tsx` the app window and its camera ·
  `src/Arcs.tsx` the ring, quarter and mark · `src/theme.ts` tokens and fonts.

## Keeping it true

- A user-visible change to a screen in the table: run `capture.mjs` and render again, the
  landing cut too (`pnpm render:landing`): the home page shows it.
- The words are the landing hero's (`apps/landing/src/components/board/Hero.tsx`). Change both together.
- A highlight names a box in `shots.json`. A missing box fails the render; it does not move silently.

## Not done yet

- **Sound.** Add a voiceover and music with `<Audio src={staticFile('…')} />` in `Root.tsx`.
- **Other shapes.** 1:1 and 9:16 for social need their own layouts (a second `<Composition>`).
- **Licence.** Remotion is free for individuals and companies of up to three people; larger
  companies need a Remotion company licence.
