import { TEAMMATE_VERDICT_WAIT_LINE } from '../../lib/claudeAutoReview.js';
import type { InsightCard, InsightPrRef, MyTurnDismissTarget } from '@pierre-review/shared';
import {
  authorName,
  pendingCardPrLabel,
  pendingHeading,
  repoShortName,
  type HeadingContext,
} from '../../lib/pendingHeadings.js';
import { cardKindLabel, myTurnReasonLabel } from './pendingLabels.js';
import { overTargetText, waitingWith, workHoursShort } from '../../lib/reviewWaits.js';
import type { StatusTone } from '../ui/StatusIcon.js';

// ONE PENDING ITEM AS ONE LINE (docs/redesign/DESIGN.md § Lists and rows). Pure, for the test.
//
// The row says WHAT it is (a few words), WHICH pull request (title + repo#N), how big, who opened
// it and how long it has waited. Everything else the card used to print lives in the side panel,
// which renders the full card (`PendingCard`, variant 'panel') — so nothing the card said is lost,
// only moved one click (or one Enter) away.
//
// THE COLOUR RULE: the row's lead mark is red when the item BLOCKS (a failing build, a merge
// conflict, a security alert), green when it can LAND, amber when the server ranked it urgent
// (`severity: 'high'`) and nothing else applies, grey otherwise. The words always say the same.

export type PendingRowTone = Extract<StatusTone, 'blocked' | 'ready' | 'neutral'> | 'urgent';

export interface PendingRowSummary {
  tone: PendingRowTone;
  /** "Review requested", "Merge conflicts", "Ready to merge" — a few words, never a sentence. */
  reason: string;
  /** The PR's title, or (a repository or a person) the card's own heading. */
  title: string;
  /** "api#12" (owner dropped when the board shares it), or the repo for a branch card. */
  ref: string | null;
  /** "+40 −8", or null when the card is not about one PR. */
  size: string | null;
  /** Who opened the PR (a person's name or the tool's brand), or null. */
  author: string | null;
  /** The instant the age measures: the heading's own clock, else when the PR was opened. */
  at: string | null;
  /** `at` is the PR's opening (the heading has no clock of its own) — the tooltip says so. */
  atIsOpened: boolean;
  /** A WORKING-hours wait that replaces the clock age ("6h") — the "Waiting on others" row, whose
   *  wait is the point of the row. Absent elsewhere. */
  waitText?: string;
  /** Set when a review on this card is over the review target: the note, for the age cell's
   *  tooltip ("Over the 4h review target — waiting 9 working hours"). The cell turns amber. */
  overTarget?: string;
  /** A short note beside the ref: on a "Waiting on others" row whose head the reader's own Limn
   *  reviewed, "Waiting for a teammate’s Limn to review". Absent elsewhere. */
  note?: string;
}

/** Does this card block a merge or a build? */
export function pendingRowBlocks(card: InsightCard): boolean {
  switch (card.kind) {
    case 'conflicts':
    case 'ci_failing':
      return true;
    case 'security':
      // A fix PR is the CURE; an alert on a PR is the block.
      return card.fix == null || card.depState === 'ci_red' || card.depState === 'conflicts';
    case 'dependency_bump':
      return card.depState === 'ci_red' || card.depState === 'conflicts';
    case 'my_turn':
      return card.reason === 'own_ci_red' || card.reason === 'own_conflicts';
    default:
      return false;
  }
}

/** Can this card's PR land now, on its own synced word? (The merge row still decides the button.) */
export function pendingRowReady(card: InsightCard): boolean {
  switch (card.kind) {
    case 'merge':
      return true;
    case 'dependency_bump':
      return card.depState === 'ready';
    case 'security':
      return card.dependencyUpdate === true && card.depState === 'ready';
    case 'my_turn':
      return (
        card.reason === 'pr_approved' ||
        (card.reason === 'own_ready' && card.own?.kind === 'ready' && card.own.forward === 'merge')
      );
    default:
      return false;
  }
}

export function pendingRowTone(card: InsightCard): PendingRowTone {
  if (pendingRowBlocks(card)) return 'blocked';
  if (pendingRowReady(card)) return 'ready';
  return card.severity === 'high' ? 'urgent' : 'neutral';
}

/** The tone's ink. Red and green by meaning; amber only for "urgent"; grey otherwise. */
export const PENDING_ROW_TONE_CLASS: Record<PendingRowTone, string> = {
  blocked: 'text-ui-danger',
  ready: 'text-ui-success',
  urgent: 'text-ui-warn',
  neutral: 'text-ui-faint',
};

/** What the tone means, in words (the lead mark's accessible name and tooltip). */
export const PENDING_ROW_TONE_WORD: Record<PendingRowTone, string> = {
  blocked: 'Blocks',
  ready: 'Can land',
  urgent: 'Urgent',
  neutral: '',
};

function isPrCard(card: InsightCard): card is InsightCard & InsightPrRef {
  return 'inMergeQueue' in card && 'prTitle' in card && 'additions' in card;
}

export function pendingRowSummary(card: InsightCard, ctx: HeadingContext): PendingRowSummary {
  const heading = pendingHeading(card, ctx);
  // A waiting row's reason IS who has it ("With sam"); its age is the working-hours wait.
  const reason =
    card.kind === 'my_turn'
      ? myTurnReasonLabel(card)
      : card.kind === 'waiting_on_others'
        ? waitingWith(card, ctx.nameOf)
        : cardKindLabel(card);
  const over =
    card.kind === 'my_turn' ||
    card.kind === 'stalled_review' ||
    card.kind === 'waiting_on_others'
      ? card.overReviewTarget
      : undefined;
  const pr = pendingCardPrLabel(card, ctx.sharedOwner);
  const prCard = isPrCard(card) ? card : null;
  const branchRef =
    pr == null && 'repoFullName' in card && typeof card.repoFullName === 'string'
      ? repoShortName(card.repoFullName, ctx.sharedOwner)
      : null;
  return {
    tone: pendingRowTone(card),
    reason,
    title: pr?.title ?? heading.lead,
    ref: pr?.ref ?? branchRef,
    size: prCard != null ? `+${prCard.additions} −${prCard.deletions}` : null,
    author: prCard != null ? authorName(prCard, ctx.nameOf) : null,
    at: heading.at ?? prCard?.openedAt ?? null,
    atIsOpened: heading.at == null && prCard?.openedAt != null,
    ...(card.kind === 'waiting_on_others' ? { waitText: workHoursShort(card.waitHours) } : {}),
    ...(over != null ? { overTarget: overTargetText(over) } : {}),
    ...(card.kind === 'waiting_on_others' && card.limnVerdictWait === true ? { note: TEAMMATE_VERDICT_WAIT_LINE } : {}),
  };
}

/** When every row in the list shares one reason, the column says nothing the tab doesn't. */
export function reasonColumnShown(reasons: readonly string[]): boolean {
  return new Set(reasons).size > 1;
}

// ── row actions (the keys) ────────────────────────────────────────────────────────────────────

/** What `e` takes off My turn — the server's per-subject dismissal. Null off My turn. */
export function dismissTargetOf(card: InsightCard): { target: MyTurnDismissTarget; label: string } | null {
  if (card.kind !== 'my_turn') return null;
  return { target: { kind: 'pr', id: card.prId }, label: `${card.repoFullName} #${card.prNumber}` };
}

/**
 * MAY `a` APPROVE FROM THE LIST? Only on a review asked OF THE READER (My turn's review request, new
 * commits since their review, a new PR in a repo they watch) — the ball rule takes that card off the
 * board once they review, so the row leaving is the truth. Never on the reader's own PR (GitHub
 * refuses), never on a card about a repository or a person. Everywhere else approving is a PR-page
 * decision.
 */
export function approveOffered(card: InsightCard, viewerId: number | null | undefined): boolean {
  if (card.kind !== 'my_turn') return false;
  if (card.reason !== 'review_request' && card.reason !== 'pushed_since' && card.reason !== 'watched_repo_pr') {
    return false;
  }
  if (viewerId != null && card.authorId === viewerId) return false;
  return true;
}

/** The PR's GitHub page for `o` (a branch card's commit page). Never rendered raw — callers pass it
 *  through `safeExternalUrl`. */
export function githubUrlOf(card: InsightCard): string | null {
  return 'githubUrl' in card && typeof card.githubUrl === 'string' ? card.githubUrl : null;
}

// ── A NARROW LIST GIVES UP CELLS BEFORE THE TITLE ────────────────────────────────────────────
//
// The row's cells have fixed widths and `hideBelow` reads the WINDOW. With a row's side panel
// docked (lg up) the list is 400px narrower than the window says: at a 1024 to 1180px window the
// title had NOTHING (the cells ran past the row's edge), 40px at 1280 and 200px at 1440. So the
// list is a size container (`PENDING_LIST_CONTAINER`) and each cell carries its
// `PENDING_HIDE_UNDER` class: it goes when keeping it would leave the title under
// `PENDING_MIN_TITLE`. What the cell said is in the side panel.
//
// The widths are `pendingHideUnder()`'s, spelled out because Tailwind reads class names from the
// source (test/pendingRow.test.ts checks the two agree). ⚠ A change to a cell's width, the row's
// gap or padding, or the order changes these numbers.

export const PENDING_MIN_TITLE = 232;
/** What a narrowing list gives up, first to last, with each cell's width (px; the row spells them in rem). */
export const PENDING_ROW_CELLS = [
  { key: 'size', width: 88 },
  { key: 'author', width: 120 },
  { key: 'reason', width: 152 },
] as const;
export type PendingRowCellKey = (typeof PENDING_ROW_CELLS)[number]['key'];
/** The parts that never go: the row's padding, the lead icon, the age, the dismiss button and
 *  the gaps between them (measured on a My turn row, the widest kind). */
const PENDING_ROW_FIXED = 142;
const PENDING_ROW_GAP = 10;

/** The list width under which each cell is hidden: with it shown, the title would fall under the minimum. Pure. */
export function pendingHideUnder(): Record<PendingRowCellKey, number> {
  const out = {} as Record<PendingRowCellKey, number>;
  let shown: readonly { key: PendingRowCellKey; width: number }[] = PENDING_ROW_CELLS;
  for (const cell of PENDING_ROW_CELLS) {
    out[cell.key] = PENDING_ROW_FIXED + shown.reduce((n, c) => n + c.width + PENDING_ROW_GAP, 0) + PENDING_MIN_TITLE;
    shown = shown.filter((c) => c.key !== cell.key);
  }
  return out;
}

/** On the list: the cells answer to ITS width, not the window's. */
export const PENDING_LIST_CONTAINER = '[container-type:inline-size]';
export const PENDING_HIDE_UNDER: Record<PendingRowCellKey, string> = {
  size: '[@container(max-width:763px)]:hidden',
  author: '[@container(max-width:665px)]:hidden',
  // Still read aloud, like the phone rule it sits beside.
  reason: '[@container(max-width:535px)]:sr-only',
};
