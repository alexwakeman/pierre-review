// PR REFERENCES IN THE REVIEW TAB → THAT PR IN LIMN (lib/reviewPrRefs.ts + its wiring).
//
//   1. PARSING: "owner/repo#N", "repo#N" and "#N" are refs; paths, URL fragments, HTML entities
//      and words that merely contain "#" are not.
//   2. RESOLUTION: on-screen PRs first; a qualified ref never falls back to another repo's number;
//      a bare name resolves only when unambiguous; the rest go in ONE sorted, capped batch.
//   3. MARKDOWN: the rehype plugin marks refs in text, never inside links or code.
//   4. THE WIRING: one provider per tab, chat under Story check and open, summaries as markdown.
//
//   ./apps/backend/node_modules/.bin/vitest run --root apps/frontend test/reviewPrRefs.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PR_REF_RESOLVE_MAX } from '@pierre-review/shared';
import {
  buildPrRefIndex,
  parsePrRefs,
  queryFor,
  refsToResolve,
  rehypeReviewPrRefs,
  resolvePrRef,
  serverIndex,
  splitPrRefs,
  type KnownPr,
} from '../src/lib/reviewPrRefs.js';

const refs = (t: string) => parsePrRefs(t).map((m) => `${m.repo ?? ''}#${m.number}@${t.slice(m.start, m.end)}`);

describe('parsePrRefs', () => {
  it('finds the three spellings', () => {
    expect(refs('Covered by ledger-library#66, merged.')).toEqual(['ledger-library#66@ledger-library#66']);
    expect(refs('See acme/api#12 and (#352).')).toEqual(['acme/api#12@acme/api#12', '#352@#352']);
    expect(refs('#7 first')).toEqual(['#7@#7']);
  });

  it('ignores what only looks like one', () => {
    expect(refs('src/a.ts#L12')).toEqual([]);
    expect(refs('https://github.com/a/b/pull/3#issuecomment-9')).toEqual([]);
    expect(refs('it&#39;s')).toEqual([]);
    expect(refs('x#12y')).toEqual([]);
    expect(refs('C##3 ##4')).toEqual([]);
    // Sentence punctuation is not part of a repo name.
    expect(refs('see api.#3')).toEqual([]);
  });

  it('splits text around refs, losslessly', () => {
    const t = 'Done in web#4 and #5.';
    const parts = splitPrRefs(t);
    expect(parts.map((p) => (typeof p === 'string' ? p : t.slice(p.start, p.end))).join('')).toBe(t);
    expect(parts.filter((p) => typeof p !== 'string')).toHaveLength(2);
  });
});

const known: KnownPr[] = [
  { prId: 1, repoFullName: 'acme/web', number: 4, title: 'Web' },
  { prId: 2, repoFullName: 'acme/ledger-library', number: 66, title: 'Engine fix' },
];

describe('resolution', () => {
  const index = buildPrRefIndex('acme/web', known);

  it('resolves on-screen PRs without asking the server', () => {
    expect(resolvePrRef({ repo: 'ledger-library', number: 66 }, index, null)?.prId).toBe(2);
    expect(resolvePrRef({ repo: 'ACME/web', number: 4 }, index, null)?.prId).toBe(1);
    expect(resolvePrRef({ repo: null, number: 4 }, index, null)?.prId).toBe(1);
    expect(refsToResolve(['ledger-library#66 and #4'], index)).toEqual([]);
  });

  it('asks for the rest in one sorted, deduplicated batch, qualified where the screen can', () => {
    expect(refsToResolve(['#9, web#9, other#3', 'x/y#1', null, 'web#9'], index)).toEqual([
      { repo: 'acme/web', number: 9 },
      { repo: 'other', number: 3 },
      { repo: 'x/y', number: 1 },
    ]);
    const many = Array.from({ length: PR_REF_RESOLVE_MAX + 5 }, (_, i) => `#${i + 100}`).join(' ');
    expect(refsToResolve([many], index)).toHaveLength(PR_REF_RESOLVE_MAX);
  });

  it('uses the server answer, and a miss stays a miss', () => {
    const server = serverIndex([
      { repo: 'other', number: 3, prId: 30, repoFullName: 'zed/other', title: 'T' },
      { repo: 'x/y', number: 1, prId: null, repoFullName: null, title: null },
    ]);
    expect(resolvePrRef({ repo: 'other', number: 3 }, index, server)?.prId).toBe(30);
    expect(resolvePrRef({ repo: 'x/y', number: 1 }, index, server)).toBeNull();
    // Not asked yet ⇒ undefined (still a candidate), never a guess.
    expect(resolvePrRef({ repo: 'never', number: 1 }, index, server)).toBeUndefined();
  });

  it('never lets a qualified ref fall back to another repo, nor an ambiguous bare name resolve', () => {
    expect(resolvePrRef({ repo: 'beta/web', number: 4 }, index, null)).toBeUndefined();
    const two = buildPrRefIndex(null, [...known, { prId: 9, repoFullName: 'beta/web', number: 4, title: null }]);
    expect(queryFor({ repo: 'web', number: 4 }, two)).toEqual({ repo: 'web', number: 4 });
    expect(resolvePrRef({ repo: 'web', number: 4 }, two, null)).toBeUndefined();
    // No viewed repo ⇒ a bare "#N" names nothing.
    expect(resolvePrRef({ repo: null, number: 4 }, two, null)).toBeNull();
  });

  it('resolves a shared bare name when only one of its repos has that number on screen', () => {
    const split = buildPrRefIndex('acme/web', [...known, { prId: 9, repoFullName: 'beta/web', number: 7, title: null }]);
    expect(resolvePrRef({ repo: 'web', number: 7 }, split, null)?.prId).toBe(9);
    expect(resolvePrRef({ repo: 'web', number: 4 }, split, null)?.prId).toBe(1);
    // Neither has #5 on screen ⇒ still the bare name for the server, which refuses an ambiguity.
    expect(queryFor({ repo: 'web', number: 5 }, split)).toEqual({ repo: 'web', number: 5 });
  });
});

describe('rehypeReviewPrRefs', () => {
  type N = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: N[] };
  const text = (value: string): N => ({ type: 'text', value });
  const el = (tagName: string, children: N[]): N => ({ type: 'element', tagName, properties: {}, children });

  it('marks refs in text, and leaves links and code alone', () => {
    const tree: N = {
      type: 'root',
      children: [
        el('p', [text('Fixed in api#3 — see '), el('a', [text('web#4')]), text('.')]),
        el('p', [el('code', [text('x#5')])]),
        el('pre', [el('code', [text('#6')])]),
      ],
    };
    rehypeReviewPrRefs()(tree as never);
    const p = tree.children![0]!;
    expect(p.children!.map((c) => c.tagName ?? c.value)).toEqual(['Fixed in ', 'a', ' — see ', 'a', '.']);
    expect(p.children![1]!.properties).toEqual({ dataPrRepo: 'api', dataPrNumber: '3' });
    expect(p.children![1]!.children![0]!.value).toBe('api#3');
    // The existing link is untouched (no data attributes added inside it).
    expect(p.children![3]!.children).toEqual([text('web#4')]);
    expect(tree.children![1]!.children![0]!.children).toEqual([text('x#5')]);
    expect(tree.children![2]!.children![0]!.children).toEqual([text('#6')]);
  });
});

describe('the Review tab wiring', () => {
  const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');
  const tab = src('components/ClaudeReviewTab.tsx');

  it('wraps the tab in ONE provider and renders the summary and findings as linked markdown', () => {
    expect(tab.match(/<ReviewTabPrRefs /g)).toHaveLength(1);
    // The summary is the band's (ClaudeReviewBand `ClampedSummary`), the shown review's own text.
    expect(src('components/ClaudeReviewBand.tsx')).toContain('<Markdown prRefs>{text}</Markdown>');
    expect(tab).toMatch(/: review\.summary\}/);
    expect(tab).toContain('<Markdown prRefs>{finding.body}</Markdown>');
  });

  it('puts the review chat under the queue block, full width, above the CI check', () => {
    const queue = tab.indexOf('<ReviewQueueView');
    const chat = tab.indexOf('<ReviewChatSection');
    const checks = tab.indexOf('{slots.checks}');
    expect(queue).toBeGreaterThan(0);
    expect(chat).toBeGreaterThan(queue);
    expect(checks).toBeGreaterThan(chat);
    // Not inside the queue view any more: the open item only carries "Add to chat".
    const view = src('components/ClaudeReviewQueue.tsx');
    expect(view).not.toMatch(/chatEl|col-start-2/);
    expect(view).toMatch(/<SendToChatButton\s+prId=\{chatPrId\}/);
  });

  it('folds SonarCloud into the list tools: no section, ONE folded line under Copy all, only the outcome shown', () => {
    expect(tab).not.toContain('ClaudeReviewSonarSection');
    const copy = tab.indexOf('<CopyAllFindingsButton');
    const line = tab.indexOf('<ClaudeReviewSonarTools');
    expect(copy).toBeGreaterThan(0);
    expect(line).toBeGreaterThan(copy);
    expect(line).toBeLessThan(tab.indexOf('<ReviewChatSection'));
    const sonar = src('components/ClaudeReviewSonar.tsx');
    expect(sonar).not.toMatch(/<ReviewSection/);
    // Closed by default: the buttons sit behind the toggle, the status beside it.
    const tools = sonar.slice(sonar.indexOf('export function ClaudeReviewSonarTools'));
    expect(tools).toMatch(/useState\(false\)/);
    expect(tools).toMatch(/data-sonar-toggle/);
    expect(tools.indexOf('data-sonar-refresh')).toBeGreaterThan(tools.indexOf('{open && '));
    // Closed, the line says the OUTCOME only: the measures and the posted line render inside the details.
    const ret = tools.slice(tools.indexOf('return ('));
    const openAt = ret.indexOf('{open && hasMore');
    expect(openAt).toBeGreaterThan(0);
    expect(ret.indexOf('details.map')).toBeGreaterThan(openAt);
    expect(ret.indexOf('{posted}')).toBeGreaterThan(openAt);
    expect(tools).toMatch(/details\.push\(\.\.\.measureParts\(snap\)\)/);
  });

  it('with no review and no thread, still draws the panel with "No review threads found" in grey (2026-12-16)', () => {
    const q = src('components/ClaudeReviewQueue.tsx');
    expect(q).toMatch(/const paneEmpty = sets\.length === 0 && emptyPane != null;/);
    expect(q).toMatch(/text-ui-mute" data-testid="review-empty-pane"/);
    const tab = src('components/ClaudeReviewTab.tsx');
    // NoRunReview no longer hides the queue when it has no rows.
    expect(tab).not.toMatch(/\(all\.length > 0 \|\| slots\.only != null\) &&/);
    expect(tab).toMatch(/emptyPane="No review threads found"/);
  });

  it('says "All findings addressed" with a tick, and opens no finding, when every row is Done (2026-12-16)', () => {
    const q = src('components/ClaudeReviewQueue.tsx');
    expect(q).toMatch(/\) : shown\.length > 0 \? \(/);
    expect(q).toMatch(/data-testid="review-all-done"/);
    expect(q).toMatch(/<CheckIcon[^>]*\/>\s*All findings addressed/);
  });

  it('SonarCloud with no result says ONE short word; the reason opens under the toggle; no ⓘ (2026-12-16)', () => {
    const sonar = src('components/ClaudeReviewSonar.tsx');
    expect(sonar).not.toMatch(/InfoButton|SonarInfo/);
    expect(sonar).toMatch(/not_analyzed: 'Not run'/);
    expect(sonar).toMatch(/not_configured: 'Not configured'/);
    expect(sonar).toMatch(/if \(snap == null\) outcome = 'Not run';/);
    // The server's full sentence is never on the line itself.
    expect(sonar).not.toMatch(/outcome = snap\.message/);
    const ret = sonar.slice(sonar.indexOf('return (', sonar.indexOf('export function ClaudeReviewSonarTools')));
    expect(ret.indexOf('{note}')).toBeGreaterThan(ret.indexOf('{open && hasMore'));
  });

  it('starts the review chat collapsed, its heading the show/hide button, and reads only once expanded', () => {
    const chat = src('components/ClaudeReviewChat.tsx');
    const section = chat.slice(chat.indexOf('export function ReviewChatSection'));
    expect(section).toMatch(/useState\(false\)/);
    expect(section).not.toMatch(/useState\(true\)/);
    // The ONE section shell, collapsible: its title is the show/hide button (shared chevron, aria-expanded).
    // HIDDEN until the list's ⋯ menu or "Add to chat" asks for it; closing it hides it again.
    expect(section).toMatch(/const \[revealed, setRevealed\] = useState\(false\)/);
    expect(section).toMatch(/if \(!revealed\) return <div ref=\{ref\} className="hidden"/);
    expect(section).toMatch(/<ReviewSection\s+title="Chat about this review"[\s\S]*?onToggle: \(\) => \{\s*setOpen\(false\);\s*setRevealed\(false\);/);
    const shell = src('components/ReviewSection.tsx');
    expect(shell).toMatch(/<h3 className=\{cls\}>\s*<button[\s\S]*?aria-expanded=\{toggle\.open\}[\s\S]*?<ChevronIcon dir=\{toggle\.open \? 'down' : 'right'\}/);
    // The thread (its one DB read) mounts only while open; the heading's count only OBSERVES the cache.
    expect(section).toMatch(/\{open && \(\s*<div id=\{bodyId\}[\s\S]*?<ReviewChatThread /);
    expect(section).toMatch(/useClaudeReviewChat\(reviewId, null, false\)/);
    // An item added to the chat expands it and scrolls it into view.
    expect(section).toMatch(/setRevealed\(true\);\s*setOpen\(true\);[\s\S]*?scrollIntoView/);
    // No wording ties the chat to the open item.
    expect(chat).not.toMatch(/about\.noun|Ask about this \$\{/);
  });

  it('renders the ticket summary as markdown and draws Story check with the shared type scale', () => {
    // The result pieces are shared by the pane and the story view (TicketReviewParts.tsx).
    const tc = src('components/TicketReviewParts.tsx');
    // Only the summary's leading prose (shared storySummaryProse), as markdown.
    expect(tc).toContain('storySummaryProse(a?.summary)');
    expect(tc).toContain('<Markdown prRefs>{summary}</Markdown>');
    expect(tc).toContain('REVIEW_ITEM_CARD');
    expect(tc).toContain('REVIEW_PROSE');
    // The old 12px grey prose is gone from every section.
    for (const f of [
      'components/TicketCoverage.tsx',
      'components/TicketReviewParts.tsx',
      'components/Ticket/StoryLedger.tsx',
      'components/ClaudeReviewThreads.tsx',
      'components/ClaudeReviewCiFailures.tsx',
      'components/ClaudeReviewFollowUp.tsx',
    ]) {
      expect(src(f)).not.toContain('break-words text-xs text-gray-700 dark:text-gray-300');
    }
  });

  it('the resolver is one batched request through the client', () => {
    const p = src('components/ReviewPrRefs.tsx');
    expect(p.match(/api\.resolvePrRefs\(/g)).toHaveLength(1);
    expect(src('api/client.ts')).toContain("'/api/prs/resolve'");
  });
});
