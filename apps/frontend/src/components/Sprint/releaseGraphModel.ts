import {
  RELEASE_PLAN_MOVES_MAX,
  isTrackerIdent,
  parseTicketIdent,
  releasePointWords,
  trackerTicketIdent,
  trackerTicketRow,
  type ReleaseCheckResult,
  type ReleaseGraph,
  type ReleaseLadderStop,
  type ReleasePointRef,
  type ReleaseWork,
} from '@pierre-review/shared';
import { ticketCardStatus, type TicketCardModel, type TicketList } from './releaseTicketsModel.js';

// "DO THESE FIRST" AND THE CARD BADGE — the pure display half (docs/RELEASES.md § Releases tab). Everything
// here reads the shared `releaseGraph(check)` fold, which the Releases tab folds ON READ from the check it
// already has: nothing here fetches.
//
//   • `releaseSteps` — the "Do these first" strip, read off THE TICKET LIST: the cards above the ★, nearest
//     first; each step the work that makes the next card(s) releasable.
//   • `workChip`     — one work item as a chip: a ticket (key, title, status; the story tray), a new tag.
//   • `ticketGraphBadges` — the ticket list's one-line badge: "Unlocks api 0.330.0" / "Holds back api 0.330.0".
//
// ⚠ UNKNOWN IS NEVER ZERO: a card still being read ends the steps ("Still reading FIN-9"); a partial stop says
// its needs are a floor.

/** How many moves the strip shows before "Show all n". */
export const PLAN_CARDS_SHOWN = 3;

/** "api 0.330.0 · web w1.1.0". */
export function pointsWords(points: ReleasePointRef[]): string {
  return points.map(releasePointWords).join(' · ');
}

/** "Unlocks api 0.330.0 · web w1.1.0"; null when nothing. */
export function unlocksWords(points: ReleasePointRef[]): string | null {
  return points.length === 0 ? null : `Unlocks ${pointsWords(points)}`;
}

export interface WorkPrChip {
  key: string;
  /** "api #50". */
  label: string;
  /** The stored PR (the PR tab), else null → `url` on GitHub. */
  prId: number | null;
  repoId: number;
  /** "acme/api" for the PR tab ('' when not known). */
  repoFullName: string;
  number: number;
  url: string;
}

export interface WorkChipModel {
  id: string;
  /** `story` opens the story tray; `tracker` links to the tracker (no ident for it); `tag` is words only. */
  kind: 'story' | 'tracker' | 'tag';
  /** "FIN-1061", or "New version tag in web for #40". */
  label: string;
  /** The hover title: key, title, status, assignee. */
  title: string;
  /** For the story. */
  ident: string | null;
  key: string | null;
  ticketTitle: string | null;
  /** The tracker's status ("In Code Review"); for a Complete ticket with an open PR, "Done · PR open". */
  status: string | null;
  /** For a tracker-only ticket (→ `safeExternalUrl`). */
  url: string | null;
  /** Complete but a PR is still open: the PRs to finish. */
  prs: WorkPrChip[];
  /** Part of a loop of tracker links. */
  inCycle: boolean;
  /** Only in the way through a tracker link. */
  viaLink: boolean;
}

/** "New version tag in web for #40". */
export function newTagWords(w: Pick<ReleaseWork, 'repoName' | 'number'>): string {
  return `New version tag in ${w.repoName ?? 'its repository'}${w.number != null ? ` for #${w.number}` : ''}`;
}

/** Repository id → full name ("acme/api"), for a PR tab's header. */
export type RepoFullNames = ReadonlyMap<number, string>;

/** `identOf`: an ident for a ticket only a tracker link names (`identForKey`), so the tray can open it too. */
export function workChip(w: ReleaseWork, fullNames: RepoFullNames = new Map(), identOf: (key: string) => string | null = () => null): WorkChipModel {
  const prs: WorkPrChip[] = w.openPrs.map((p) => ({
    key: `${p.repoId}#${p.number}`,
    label: `${p.repoName} #${p.number}`,
    prId: p.prId,
    repoId: p.repoId,
    repoFullName: fullNames.get(p.repoId) ?? '',
    number: p.number,
    url: p.url,
  }));
  if (w.kind === 'new_tag') {
    const label = newTagWords(w);
    return { id: w.id, kind: 'tag', label, title: `${label}: merged work no version tag holds yet`, ident: null, key: null, ticketTitle: null, status: null, url: null, prs: [], inCycle: false, viaLink: false };
  }
  const key = w.key ?? w.ident ?? w.id;
  const parts = [w.title != null ? `${key} “${w.title}”` : key];
  if (w.state === 'open_pr') parts.push(`${w.statusName ?? 'Complete'}, pull request still open`);
  else if (w.statusName != null) parts.push(w.statusName);
  if (w.assigneeName != null) parts.push(w.assigneeName);
  if (w.state === 'tracker_link') parts.push('in the way through a tracker link');
  const ident = w.id.startsWith('t:') ? w.ident : w.key != null ? identOf(w.key) : null;
  const status = w.state === 'open_pr' ? `${w.statusName ?? 'Complete'} · PR open` : w.statusName;
  return {
    id: w.id,
    kind: ident != null ? 'story' : 'tracker',
    label: key,
    title: parts.join(' · '),
    ident,
    key,
    ticketTitle: w.title,
    status,
    url: w.url,
    prs,
    inCycle: w.inCycle,
    viaLink: w.state === 'tracker_link',
  };
}

/** A ticket the steps name (a card the step makes releasable): key, title and the tracker's status. */
export interface StepTicketModel {
  ident: string;
  key: string;
  title: string | null;
  /** The tracker's own words ("In Code Review"); null = not read. */
  status: string | null;
}

export interface ReleaseStepModel {
  /** 1-based step. */
  step: number;
  /** THE best next move: the work under the cards just above the ★. */
  best: boolean;
  work: WorkChipModel[];
  /** The list's cards releasable once this step (and those before it) is done, oldest first — the cards
   *  directly above the ★, in the list's own order. */
  releases: StepTicketModel[];
  /** The tags those cards sit in ("api 0.330.0"). */
  tags: string[];
  /** Some of that work is still being read: what it needs is a floor. */
  partial: boolean;
}

export interface ReleaseSteps {
  steps: ReleaseStepModel[];
  /** The walk stopped at a card still being read (its needs are not known yet); null = it did not. */
  stoppedAt: StepTicketModel | null;
}

const stepTicket = (c: TicketCardModel): StepTicketModel => ({
  ident: c.ticket.ident,
  key: c.ticket.key,
  title: c.ticket.title,
  status: ticketCardStatus(c.ticket),
});

/** A ticket only a tracker link names, as an ident the story tray can open: the check's own tickets' tracker
 *  (provider and API root) with that key. null when the check has no ticket to read it from, or the key does
 *  not fit the tracker. */
export function identForKey(check: Pick<ReleaseCheckResult, 'tickets'>, key: string): string | null {
  for (const t of check.tickets) {
    const parsed = parseTicketIdent(t.ident);
    if (!isTrackerIdent(parsed)) continue;
    const row = trackerTicketRow(parsed);
    const ident = trackerTicketIdent(row.provider, row.apiRoot, key);
    return parseTicketIdent(ident) != null ? ident : null;
  }
  return null;
}

/**
 * "DO THESE FIRST", read off THE TICKET LIST (owner, 2026-12-04): the cards ABOVE the ★, walked upwards from
 * it — the order the reader sees them. Each card's needs are the release graph's CUMULATIVE needs (the
 * tracker's links included) of the stop holding its latest tag, in every repository where its work is past
 * the candidate. A step is the work a card adds to what the steps below it already finish; a card that adds
 * nothing becomes releasable with the step below it. Pure.
 *
 * ⚠ UNKNOWN IS NEVER ZERO: a card still being read — or whose tag lies past a tag still being checked — ENDS
 * the walk (`stoppedAt`); a partial stop marks the step `partial`. A card the tracker could not give never
 * stops a release and is skipped; so is a card whose needs the graph does not hold (never "nothing needed").
 */
export function releaseSteps(
  list: Pick<TicketList, 'tickets' | 'anchor'>,
  g: ReleaseGraph,
  check: ReleaseCheckResult,
  fullNames: RepoFullNames = new Map(),
): ReleaseSteps {
  const stopOf = stopsByTag(g, check);
  const byId = new Map(g.work.map((w) => [w.id, w]));
  const order = new Map(g.work.map((w, i) => [w.id, i]));
  const repoNames = new Map(check.repos.map((r) => [r.repoId, r.name]));
  const identOf = (key: string): string | null => identForKey(check, key);
  const done = new Set<string>();
  const steps: ReleaseStepModel[] = [];
  let stoppedAt: StepTicketModel | null = null;
  const top = list.anchor ?? list.tickets.length;
  for (let i = top - 1; i >= 0; i -= 1) {
    const c = list.tickets[i]!;
    if (c.mark === 'ok' || c.mark === 'missing') continue;
    if (c.mark === 'checking') {
      stoppedAt = stepTicket(c);
      break;
    }
    const needs = new Set<string>();
    const tags: string[] = [];
    let partial = false;
    let unknown = false;
    for (const r of c.ticket.repos) {
      if (r.state !== 'after_candidate') continue;
      const tag = c.latest.find((l) => l.repoId === r.repoId)?.tagName ?? null;
      if (tag == null) continue;
      const stop = stopOf.get(`${r.repoId}:${tag}`);
      if (stop == null) {
        unknown = true;
        break;
      }
      for (const id of stop.needs) needs.add(id);
      for (const id of stop.via) needs.add(id);
      partial ||= stop.partial;
      tags.push(`${repoNames.get(r.repoId) ?? ''} ${tag}`.trim());
    }
    if (unknown) {
      stoppedAt = stepTicket(c);
      break;
    }
    // Its own work, when the card is not ready itself (an open PR in a repository with no tag yet).
    if (c.mark === 'blocked' && byId.has(`t:${c.ticket.ident}`)) needs.add(`t:${c.ticket.ident}`);
    if (needs.size === 0) continue;
    const rest = [...needs].filter((id) => !done.has(id) && byId.has(id));
    const last = steps[steps.length - 1];
    if (rest.length === 0 && last != null) {
      last.releases.push(stepTicket(c));
      for (const t of tags) if (!last.tags.includes(t)) last.tags.push(t);
      last.partial ||= partial;
      continue;
    }
    if (rest.length === 0) continue;
    if (steps.length >= RELEASE_PLAN_MOVES_MAX) break;
    rest.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    for (const id of rest) done.add(id);
    steps.push({
      step: steps.length + 1,
      best: steps.length === 0,
      work: rest.map((id) => workChip(byId.get(id)!, fullNames, identOf)),
      releases: [stepTicket(c)],
      tags,
      partial,
    });
  }
  return { steps, stoppedAt };
}

/** The steps' window: the first `PLAN_CARDS_SHOWN`, or all; `hidden` = how many "Show all n" would add. */
export function planWindow<T>(cards: T[], all: boolean): { shown: T[]; hidden: number } {
  if (all || cards.length <= PLAN_CARDS_SHOWN) return { shown: cards, hidden: 0 };
  return { shown: cards.slice(0, PLAN_CARDS_SHOWN), hidden: cards.length - PLAN_CARDS_SHOWN };
}

/** Every newer tag → the ladder stop that holds it (a stop covers a run of `tags` tags, named by the
 *  highest). A tag past a tag still being checked has no stop. */
function stopsByTag(g: ReleaseGraph, check: ReleaseCheckResult): Map<string, ReleaseLadderStop> {
  const out = new Map<string, ReleaseLadderStop>();
  for (const l of g.ladders) {
    // The same order the fold reads: the newer tags (not the candidate, not the older band), oldest first.
    const repo = check.repos.find((r) => r.repoId === l.repoId);
    const tags = (repo?.tags ?? []).filter((t) => !t.isCandidate && t.band !== 'older').reverse().map((t) => t.name);
    let i = 0;
    for (const st of l.stops) {
      out.set(`${l.repoId}:${st.tagName}`, st);
      for (const name of tags.slice(i, i + st.tags)) out.set(`${l.repoId}:${name}`, st);
      i += st.tags;
    }
  }
  return out;
}

export interface TicketGraphBadge {
  tone: 'unlocks' | 'holds';
  text: string;
}

/** Per ticket ident: "Unlocks api 0.330.0" (finishing it alone makes these releasable) else "Holds back
 *  api 0.330.0" (the first point it holds back). Only tickets that are work items get one. */
export function ticketGraphBadges(g: ReleaseGraph): Map<string, TicketGraphBadge> {
  const out = new Map<string, TicketGraphBadge>();
  for (const w of g.work) {
    if (!w.id.startsWith('t:') || w.ident == null) continue;
    const unlocks = unlocksWords(w.unlocksAlone);
    if (unlocks != null) out.set(w.ident, { tone: 'unlocks', text: unlocks });
    else if (w.holds[0] != null) out.set(w.ident, { tone: 'holds', text: `Holds back ${releasePointWords(w.holds[0])}` });
  }
  return out;
}
