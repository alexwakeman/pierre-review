// THE PR DESCRIPTION A PROMPT SHOWS IS GITHUB'S, NOT THE STORED COPY (live-pr-body.ts). Lean storage
// leaves `pull_requests.body` NULL on a default install, so a review read "(no description provided)"
// and a finding answered in the description never closed on a teammate's machine.
import { describe, expect, it, vi } from 'vitest';
import { livePrBody, withLivePrBody } from './live-pr-body.js';
import { PeerReadUnavailable, type PeerGithub, type PeerPrMeta } from './peer-tools/github.js';

const target = { owner: 'acme', name: 'harness', number: 302, body: null as string | null };

function meta(body: string): PeerPrMeta {
  return { owner: 'acme', name: 'harness', number: 302, title: 't', state: 'open', headRef: null, headSha: null, baseRef: null, author: null, body };
}

function ctxWith(pr: PeerGithub['pr'] | null) {
  const warn = vi.fn();
  const github = pr == null ? {} : { peerGithub: () => ({ pr }) as unknown as PeerGithub };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { ctx: { github, log: { warn } } as any, warn };
}

describe('livePrBody', () => {
  it("reads GitHub's description when the stored copy is NULL (lean storage)", async () => {
    const pr = vi.fn(async () => meta('Automatic approval of high-impact PRs is intentional.'));
    const { ctx } = ctxWith(pr);
    expect(await livePrBody(ctx, 1, target)).toBe('Automatic approval of high-impact PRs is intentional.');
    expect(pr).toHaveBeenCalledWith('acme', 'harness', 302);
  });

  it("prefers GitHub's text over a stale stored copy", async () => {
    const { ctx } = ctxWith(async () => meta('edited'));
    expect(await livePrBody(ctx, 1, { ...target, body: 'before the edit' })).toBe('edited');
  });

  it('an empty description on GitHub is a positive answer, not a fall-back', async () => {
    const { ctx } = ctxWith(async () => meta(''));
    expect(await livePrBody(ctx, 1, { ...target, body: 'stale text' })).toBe('');
  });

  it('falls back to the stored copy when GitHub cannot be read, and never throws', async () => {
    const { ctx, warn } = ctxWith(async () => {
      throw new PeerReadUnavailable('rate_limited', 'low budget');
    });
    expect(await livePrBody(ctx, 1, { ...target, body: 'stored' })).toBe('stored');
    expect(warn).toHaveBeenCalledOnce();
  });

  it('uses the stored copy when there is no peer seam (a test ctx)', async () => {
    const { ctx } = ctxWith(null);
    expect(await livePrBody(ctx, 1, { ...target, body: 'stored' })).toBe('stored');
  });

  it('withLivePrBody keeps every other field', async () => {
    const { ctx } = ctxWith(async () => meta('live'));
    const out = await withLivePrBody(ctx, 1, { ...target, title: 'T', headSha: 'abc' });
    expect(out).toEqual({ ...target, title: 'T', headSha: 'abc', body: 'live' });
  });
});
