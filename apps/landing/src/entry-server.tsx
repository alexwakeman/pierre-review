import { renderToStaticMarkup } from 'react-dom/server';
import App from './App';
import { setStaticPath } from './router';
import { ROUTE_SEO, NOT_FOUND_SEO, PRERENDER_PATHS, INDEXABLE_PATHS, SITE_URL, OG_IMAGE, OG_IMAGE_ALT } from './lib/routes';
import { structuredDataJson } from './lib/structured-data';
import { pageForPath } from './docs/manifest';
import { SITE_NAME } from './lib/site';
import { loadDocs } from './docs-loader';
import { docsRouteSeo } from './docs/seo';

/** Load the docs chunk once, before the first render() of a docs route (prerender.mjs awaits it). */
export async function prepare(): Promise<void> {
  await loadDocs();
}

/** Every docs route (/docs and each page) with its title and description, in reading order. */
export const DOC_ROUTE_SEO = docsRouteSeo();
export const DOC_PATHS = Object.keys(DOC_ROUTE_SEO);

// Build-time render entry. Vite bundles this for Node (`vite build --ssr`), and
// prerender.mjs calls render() once per route to bake real HTML into dist/.
// It is NEVER part of the browser bundle — main.tsx remains the only client entry.
//
// renderToStaticMarkup, not renderToString: nothing here is hydrated (the client
// does a fresh createRoot() render), so the data-reactroot / comment markers that
// renderToString emits for hydration would be dead weight in every page.

// SITE_NAME travels with the SEO table so prerender.mjs can bake og:site_name and
// the OG image alt text without keeping its own copy of the product name — the
// identity stays a single value in lib/site.ts.
export { ROUTE_SEO, NOT_FOUND_SEO, PRERENDER_PATHS, INDEXABLE_PATHS, SITE_URL, OG_IMAGE, OG_IMAGE_ALT, SITE_NAME };

/** The JSON-LD of one route, as script text (lib/structured-data.ts). A docs page gets its
 *  breadcrumb from the manifest's title. */
export function structuredData(path: string): string {
  return structuredDataJson(path, { docTitle: pageForPath(path)?.meta.title });
}

/** Render one route to static HTML for injection into the index.html shell. */
export function render(path: string): string {
  // App reads the route through router.currentPath(), which falls back to this
  // in Node. Set it before rendering or every page comes out as the home page.
  setStaticPath(path);
  return renderToStaticMarkup(<App />);
}
