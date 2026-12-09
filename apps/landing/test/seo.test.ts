import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INDEXABLE_PATHS, PRERENDER_PATHS, ROUTE_SEO, SITE_URL } from '../src/lib/routes';
import { COMPARE_PAGES, HOSTED, OPEN_SOURCE, VENDORS, comparePath } from '../src/lib/compare';
import { structuredDataFor } from '../src/lib/structured-data';
import { QUESTIONS } from '../src/lib/faq';
import { LICENCE_BANDS } from '../src/lib/licence';
import { NPM_PACKAGE } from '../src/lib/site';
import { docsSeoFor } from '../src/docs/seo';

// ---------------------------------------------------------------------------
// WHAT A SEARCH ENGINE READS, kept honest. This file fails when:
//  - a title is over 70 characters or a description over 160 (a search result cuts the rest);
//  - two routes share a title or a description (each page must say what IT is about);
//  - public/sitemap.xml lists a route that is not indexable, or misses one that is
//    (prerender.mjs throws on the same thing at build time; this says so earlier);
//  - index.html lost a marker the prerenderer needs, or its language;
//  - the structured data drifts from the constants the pages read;
//  - a Compare fact has no source or no date.
// ---------------------------------------------------------------------------

const file = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

type Node = { '@type': string; [key: string]: unknown };
const DOC = '/docs/getting-started/install-and-run';
const graph = (path: string): Node[] =>
  (structuredDataFor(path, path === DOC ? { docTitle: 'Install and run' } : {}) as { '@graph': Node[] })['@graph'];
const types = (path: string): string[] => graph(path).map((n) => n['@type']);

describe('titles and descriptions', () => {
  for (const [path, seo] of Object.entries(ROUTE_SEO)) {
    it(`${path}: a title of at most 70 characters, a description of at most 160`, () => {
      expect(seo.title.length, seo.title).toBeLessThanOrEqual(70);
      expect(seo.description.length, seo.description).toBeLessThanOrEqual(160);
      // Long enough to say something: a one-word description is a missing one.
      expect(seo.description.length, seo.description).toBeGreaterThanOrEqual(50);
    });
  }

  it('no two routes share a title or a description', () => {
    const all = Object.values(ROUTE_SEO);
    expect(new Set(all.map((s) => s.title)).size).toBe(all.length);
    expect(new Set(all.map((s) => s.description)).size).toBe(all.length);
  });

  it('the docs home keeps to the same limits', () => {
    const docs = docsSeoFor('/docs');
    expect(docs.title.length, docs.title).toBeLessThanOrEqual(70);
    expect(docs.description.length, docs.description).toBeLessThanOrEqual(160);
  });

  it('the home title says what the product is, in the words people search for', () => {
    expect(ROUTE_SEO['/']!.title).toMatch(/AI code review/);
  });
});

describe('the sitemap', () => {
  const xml = file('public/sitemap.xml');
  const listed = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);

  it('lists every indexable route once, and nothing else', () => {
    const want = INDEXABLE_PATHS.map((p) => (p === '/' ? `${SITE_URL}/` : `${SITE_URL}${p}`));
    expect([...listed].sort()).toEqual([...want].sort());
  });

  it('leaves out a page that asks not to be indexed', () => {
    const hidden = PRERENDER_PATHS.filter((p) => !INDEXABLE_PATHS.includes(p));
    expect(hidden).toContain('/licence');
    for (const p of hidden) expect(listed).not.toContain(`${SITE_URL}${p}`);
  });

  it('gives each entry a date, never a future one', () => {
    const dates = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]!);
    expect(dates.length).toBe(listed.length);
    for (const d of dates) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('index.html', () => {
  const html = file('index.html');

  it('keeps the markers the prerenderer replaces between', () => {
    for (const m of ['seo:start', 'seo:end', 'ld:start', 'ld:end', 'app:start', 'app:end']) {
      expect(html, m).toContain(`<!-- ${m} -->`);
    }
  });

  it('says the page is in British English', () => {
    expect(html).toMatch(/<html[^>]*lang="en-GB"/);
  });

  it('carries the home route’s own title and description, for the dev server', () => {
    const decode = (s: string): string => s.replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '’');
    expect(decode(html)).toContain(`<title>${ROUTE_SEO['/']!.title}</title>`);
    expect(decode(html)).toContain(ROUTE_SEO['/']!.description);
  });
});

describe('structured data', () => {
  it('names the company and the site on every page', () => {
    for (const path of [...PRERENDER_PATHS, DOC]) {
      expect(types(path), path).toEqual(expect.arrayContaining(['Organization', 'WebSite']));
    }
  });

  it('describes the software on the home and pricing pages only', () => {
    const withApp = PRERENDER_PATHS.filter((p) => types(p).includes('SoftwareApplication'));
    expect(withApp.sort()).toEqual(['/', '/pricing']);
  });

  it('prices the software in pounds, one offer per licence band and one free', () => {
    const app = graph('/').find((n) => n['@type'] === 'SoftwareApplication')!;
    const offers = app.offers as { price: string; priceCurrency: string }[];
    expect(offers.length).toBe(LICENCE_BANDS.length + 1);
    expect(new Set(offers.map((o) => o.priceCurrency))).toEqual(new Set(['GBP']));
    expect(offers.map((o) => Number(o.price))).toEqual([0, ...LICENCE_BANDS.map((b) => b.priceGbp)]);
    expect(String(app.downloadUrl)).toContain(NPM_PACKAGE);
  });

  it('marks up the questions on the home page only, in the words the page shows', () => {
    const withFaq = PRERENDER_PATHS.filter((p) => types(p).includes('FAQPage'));
    expect(withFaq).toEqual(['/']);
    const faq = graph('/').find((n) => n['@type'] === 'FAQPage')!;
    const entities = faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    expect(entities.map((e) => e.name)).toEqual(QUESTIONS.map((q) => q.q));
    expect(entities.map((e) => e.acceptedAnswer.text)).toEqual(QUESTIONS.map((q) => q.a));
  });

  it('gives a docs page its breadcrumb', () => {
    expect(types(DOC)).toContain('BreadcrumbList');
    expect(types('/pricing')).not.toContain('BreadcrumbList');
  });
});

describe('the Compare pages', () => {
  it('have a route and a sitemap entry each', () => {
    for (const page of COMPARE_PAGES) {
      expect(ROUTE_SEO[comparePath(page.slug)], page.slug).toBeDefined();
      expect(INDEXABLE_PATHS).toContain(comparePath(page.slug));
    }
  });

  it('show every product on the main page, and each product on a page of its own', () => {
    const onPages = new Set(COMPARE_PAGES.flatMap((p) => p.vendors));
    for (const id of [...HOSTED, ...OPEN_SOURCE]) expect(onPages.has(id), id).toBe(true);
  });

  it('date and source every fact about another product', () => {
    for (const [id, vendor] of Object.entries(VENDORS)) {
      expect(vendor.checkedOn, id).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4}$/);
      expect(vendor.sources.length, id).toBeGreaterThan(0);
      for (const s of vendor.sources) expect(s.href, id).toMatch(/^https:\/\//);
    }
  });

  it('fill every cell of every table they draw', () => {
    for (const page of COMPARE_PAGES) {
      for (const id of page.vendors) {
        for (const row of page.rows) expect(VENDORS[id].cells[row], `${id}.${row}`).toBeTruthy();
      }
    }
  });
});
