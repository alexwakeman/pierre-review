import { SITE_URL } from './routes';
import { FREE_TEAM_SIZE, INSTALL_COMMAND, NODE_MIN_VERSION, NPM_PACKAGE, NPM_URL, REPO_URL, SITE_NAME } from './site';
import { LICENCE_BANDS, VENDOR_ADDRESS, VENDOR_NAME, bandLabel } from './licence';
import { QUESTIONS } from './faq';

// ---------------------------------------------------------------------------
// The structured data (JSON-LD) of each route, baked into its HTML by prerender.mjs between
// the `ld:start` / `ld:end` markers of index.html.
//
// ⚠ PER ROUTE, NOT ONE BLOCK FOR THE SITE. It was one hand-written block in index.html,
// copied into every page: the same SoftwareApplication on the privacy policy and the 404,
// with a download link to the package's OLD name and a Node version one behind. Everything
// here is built from the constants the pages themselves read (lib/site.ts, lib/licence.ts,
// lib/faq.ts), so a rename or a price change cannot leave it behind.
//
//   every page      Organization (the company, its registered address) + WebSite
//   / and /pricing  + SoftwareApplication, with the free offer and each licence band in GBP
//   /               + FAQPage, the words of the "Questions" tiles. ONE page only: the same
//                   questions marked up on several URLs is a duplicate to a search engine.
//   /docs/<page>    + BreadcrumbList (Docs → the page)
//
// index.html keeps only a two-line fallback (the company and the site) for the dev server.
// ---------------------------------------------------------------------------

const ORG_ID = `${SITE_URL}/#org`;
const SITE_ID = `${SITE_URL}/#site`;

const organization = {
  '@type': 'Organization',
  '@id': ORG_ID,
  name: SITE_NAME,
  legalName: VENDOR_NAME,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/icon-512.png`,
  address: {
    '@type': 'PostalAddress',
    streetAddress: VENDOR_ADDRESS.street,
    addressLocality: VENDOR_ADDRESS.locality,
    addressRegion: VENDOR_ADDRESS.region,
    postalCode: VENDOR_ADDRESS.postalCode,
    addressCountry: VENDOR_ADDRESS.country,
  },
  sameAs: [REPO_URL, NPM_URL],
};

const website = {
  '@type': 'WebSite',
  '@id': SITE_ID,
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  inLanguage: 'en-GB',
  publisher: { '@id': ORG_ID },
};

/** The free offer, then one offer per licence band (lib/licence.ts): GBP a year, before VAT. */
const offers = [
  {
    '@type': 'Offer',
    name: `Free, for up to ${FREE_TEAM_SIZE} people`,
    description: `Every feature, free for individuals and for organisations where no more than ${FREE_TEAM_SIZE} people use it.`,
    price: '0',
    priceCurrency: 'GBP',
    url: `${SITE_URL}/pricing`,
  },
  ...LICENCE_BANDS.map((band, i) => ({
    '@type': 'Offer',
    name: `Licence for ${bandLabel(i)}`,
    description: `One licence a year for an organisation where ${bandLabel(i)} use ${SITE_NAME}. The price is before VAT.`,
    price: String(band.priceGbp),
    priceCurrency: 'GBP',
    url: `${SITE_URL}/pricing`,
  })),
];

const software = {
  '@type': 'SoftwareApplication',
  '@id': `${SITE_URL}/#app`,
  name: SITE_NAME,
  alternateName: NPM_PACKAGE,
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'macOS, Linux, Windows',
  softwareRequirements: `Node.js ${NODE_MIN_VERSION} or later`,
  downloadUrl: NPM_URL,
  description: `AI code review that runs on your own machine, on your own Claude or Codex: every pull request is checked against its ticket and your docs, and what it finds is fixed in a sandbox. Install with ${INSTALL_COMMAND}.`,
  url: `${SITE_URL}/`,
  publisher: { '@id': ORG_ID },
  offers,
  softwareHelp: { '@type': 'CreativeWork', url: `${SITE_URL}/docs` },
};

const faq = {
  '@type': 'FAQPage',
  '@id': `${SITE_URL}/#faq`,
  mainEntity: QUESTIONS.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
};

function breadcrumbs(path: string, title: string): Record<string, unknown> {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Docs', item: `${SITE_URL}/docs` },
      { '@type': 'ListItem', position: 2, name: title, item: `${SITE_URL}${path}` },
    ],
  };
}

/** The routes that describe the product and its price. */
const SOFTWARE_ROUTES = new Set(['/', '/pricing']);

export interface StructuredDataOptions {
  /** A docs page's own title (docs/manifest.ts), for its breadcrumb. */
  docTitle?: string;
}

/** The JSON-LD graph of one route. */
export function structuredDataFor(path: string, opts: StructuredDataOptions = {}): Record<string, unknown> {
  const graph: Array<Record<string, unknown>> = [organization, website];
  if (SOFTWARE_ROUTES.has(path)) graph.push(software);
  if (path === '/') graph.push(faq);
  if (path.startsWith('/docs/') && opts.docTitle) graph.push(breadcrumbs(path, opts.docTitle));
  return { '@context': 'https://schema.org', '@graph': graph };
}

/** The same, as the text of a `<script type="application/ld+json">`: `<` is escaped so no
 *  string in it can close the script element. */
export function structuredDataJson(path: string, opts: StructuredDataOptions = {}): string {
  return JSON.stringify(structuredDataFor(path, opts), null, 2).replace(/</g, '\\u003c');
}
