// THE STORY'S WORK SUMMARY (docs/CLAUDE-REVIEW.md § Work summaries). Pure: seams stand in for the DB.
//   1. The validator: cleans, folds whitespace, cuts to three sentences; refuses a PR ref, a repo name,
//      a URL, an empty or over-long answer.
//   2. The maker: writes ONCE per text hash (a current summary is never rewritten), skips when over
//      the budget (no call), when there is no text, no credential or no model; one retry on a refused
//      answer; spend recorded.
//   3. `noteStoryLooked`: fire-and-forget, one per ticket at a time.
import { describe, expect, it, vi } from 'vitest';
import { workSummaryTextHash } from '../../db/work-summaries.js';
import { makeWorkSummary, noteStoryLooked, workSummaryIdle, type WorkSummarySeams } from './manager.js';
import { validateWorkSummary, WORK_SUMMARY_MAX_CHARS } from './validate.js';
import { WORK_SUMMARY_SYSTEM, workSummaryPrompt } from './prompt.js';

const TEXT = { title: 'Export a report as CSV', description: 'Managers need the data in a spreadsheet.', acceptanceCriteria: '- A CSV button' };
const GOOD = 'Managers can download any report as a CSV file. The file keeps the columns shown on screen.';

/* eslint-disable @typescript-eslint/no-explicit-any */
function ctxWith(answers: string[], o: { auth?: 'ok' | 'none'; complete?: boolean } = {}) {
  const complete = vi.fn(async () => ({ text: answers.shift() ?? '', usage: { inputTokens: 1000, outputTokens: 100 } }));
  const recordAiUsage = vi.fn(async () => {});
  const ctx: any = {
    log: { info: () => {}, warn: () => {} },
    llm: { detectAuth: () => ({ status: o.auth ?? 'ok' }), ...(o.complete === false ? {} : { complete }) },
    recordAiUsage,
  };
  return { ctx, complete, recordAiUsage };
}

function seams(o: Partial<WorkSummarySeams> & { current?: string | null; text?: typeof TEXT | null } = {}) {
  const store = vi.fn(async () => {});
  const s: WorkSummarySeams = {
    aiEnabled: true,
    read: async () => ({ text: o.text === undefined ? TEXT : o.text, current: o.current ?? null }),
    store,
    allowed: o.allowed ?? (async () => true),
  };
  return { s, store };
}

describe('validateWorkSummary', () => {
  it('cleans the answer, folds whitespace and keeps at most three sentences', () => {
    expect(validateWorkSummary('  "Summary:  Managers   can\n download reports."  ')).toEqual({ ok: true, summary: 'Managers can download reports.' });
    expect(validateWorkSummary('**One.** Two!\n\n- Three? Four. Five.')).toEqual({ ok: true, summary: 'One. Two! Three?' });
    expect(validateWorkSummary('No full stop at the end')).toEqual({ ok: true, summary: 'No full stop at the end.' });
  });

  it('refuses a PR, a repository, a URL, an empty or an over-long answer', () => {
    expect(validateWorkSummary('Builds on #123 to add the export.')).toMatchObject({ ok: false, reason: 'pr_ref' });
    expect(validateWorkSummary('Follows PR 42.')).toMatchObject({ ok: false, reason: 'pr_ref' });
    expect(validateWorkSummary('The pull request 7 adds it.')).toMatchObject({ ok: false, reason: 'pr_ref' });
    expect(validateWorkSummary('Changes acme/web to add a button.')).toMatchObject({ ok: false, reason: 'repo_name' });
    expect(validateWorkSummary('See https://example.com for details.')).toMatchObject({ ok: false, reason: 'url' });
    expect(validateWorkSummary('   ')).toMatchObject({ ok: false, reason: 'empty' });
    expect(validateWorkSummary(`${'a'.repeat(WORK_SUMMARY_MAX_CHARS + 5)}.`)).toMatchObject({ ok: false, reason: 'too_long' });
    // A plain "&#123;"-free sentence with a number is fine.
    expect(validateWorkSummary('Adds 3 export formats.')).toMatchObject({ ok: true });
  });
});

describe('the prompt', () => {
  it('fences the ticket and forbids naming repos and PRs', () => {
    const p = workSummaryPrompt(TEXT, 'n0nce');
    expect(p).toContain('---BEGIN TICKET n0nce---');
    expect(p).toContain('Title: Export a report as CSV');
    expect(p).toContain('Acceptance criteria:\n- A CSV button');
    expect(WORK_SUMMARY_SYSTEM).toMatch(/Never name a repository/);
    expect(WORK_SUMMARY_SYSTEM).toMatch(/at most three short sentences/);
  });
});

describe('makeWorkSummary', () => {
  it('writes once for the current text hash and records the spend', async () => {
    const { ctx, complete, recordAiUsage } = ctxWith([GOOD]);
    const { s, store } = seams();
    expect(await makeWorkSummary(ctx, 1, 2, 'jira:x#A-1', s)).toBe('stored');
    expect(complete).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledWith(1, 'jira:x#A-1', workSummaryTextHash(TEXT), { summary: GOOD, provider: 'claude', model: 'claude-haiku-5-5' });
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ accountId: 1, seam: 'summary', feature: 'story_work_summary' }));
  });

  it('never rewrites a summary current for this text', async () => {
    const { ctx, complete } = ctxWith([GOOD]);
    const { s, store } = seams({ current: 'Already here.' });
    expect(await makeWorkSummary(ctx, 1, 2, 'i', s)).toBe('present');
    expect(complete).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it('skips when over the budget — no call, nothing stored', async () => {
    const { ctx, complete } = ctxWith([GOOD]);
    const { s, store } = seams({ allowed: async () => false });
    expect(await makeWorkSummary(ctx, 1, 2, 'i', s)).toBe('over_budget');
    expect(complete).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it('asks the ONE budget gate (ctx.aiBudget) when no seam is given', async () => {
    const { ctx, complete } = ctxWith([GOOD]);
    const allowAutomaticRun = vi.fn(async () => false);
    ctx.aiBudget = { allowAutomaticRun };
    const { s } = seams();
    delete s.allowed;
    expect(await makeWorkSummary(ctx, 1, 2, 'i', s)).toBe('over_budget');
    expect(allowAutomaticRun).toHaveBeenCalledWith(1, 'story work summary');
    expect(complete).not.toHaveBeenCalled();
  });

  it('skips with no text, no credential, no model or AI off', async () => {
    expect(await makeWorkSummary(ctxWith([GOOD]).ctx, 1, 2, 'i', seams({ text: null }).s)).toBe('no_text');
    expect(await makeWorkSummary(ctxWith([GOOD]).ctx, 1, 2, 'i', seams({ text: { title: ' ', description: '', acceptanceCriteria: '' } }).s)).toBe('no_text');
    expect(await makeWorkSummary(ctxWith([GOOD], { auth: 'none' }).ctx, 1, 2, 'i', seams().s)).toBe('no_credential');
    expect(await makeWorkSummary(ctxWith([GOOD], { complete: false }).ctx, 1, 2, 'i', seams().s)).toBe('no_model');
    expect(await makeWorkSummary(ctxWith([GOOD]).ctx, 1, 2, 'i', { ...seams().s, aiEnabled: false })).toBe('off');
  });

  it('retries once on a refused answer, then gives up without storing', async () => {
    const a = ctxWith(['Fixes #12.', GOOD]);
    const sa = seams();
    expect(await makeWorkSummary(a.ctx, 1, 2, 'i', sa.s)).toBe('stored');
    expect(a.complete).toHaveBeenCalledTimes(2);
    const b = ctxWith(['Fixes #12.', 'Touches acme/web.']);
    const sb = seams();
    expect(await makeWorkSummary(b.ctx, 1, 2, 'i', sb.s)).toBe('refused');
    expect(sb.store).not.toHaveBeenCalled();
  });

  it('a thrown call is a failure, never a throw', async () => {
    const { ctx } = ctxWith([]);
    ctx.llm.complete = async () => {
      throw new Error('boom');
    };
    expect(await makeWorkSummary(ctx, 1, 2, 'i', seams().s)).toBe('failed');
  });
});

describe('noteStoryLooked', () => {
  it('runs in the background, once per ticket while one is queued or running', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { ctx } = ctxWith([GOOD, GOOD]);
    const reads = vi.fn(async () => {
      await gate;
      return { text: TEXT, current: null };
    });
    const { s, store } = seams();
    s.read = reads;
    noteStoryLooked(ctx, 1, 2, 'jira:x#A-1', s);
    noteStoryLooked(ctx, 1, 2, 'jira:x#A-1', s);
    release();
    await workSummaryIdle();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('a context with no one-shot call queues nothing', async () => {
    const { ctx } = ctxWith([GOOD], { complete: false });
    const { s } = seams();
    const read = vi.fn(s.read!);
    s.read = read;
    noteStoryLooked(ctx, 1, 2, 'i', s);
    await workSummaryIdle();
    expect(read).not.toHaveBeenCalled();
  });
});
