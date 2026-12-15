// THE PR DESCRIPTION, READ FROM GITHUB WHEN A MODEL IS ABOUT TO SEE IT.
//
// The stored `pull_requests.body` is NULL on a default install: lean storage leaves the description
// out of the sync (`PERSIST_BODIES` unset, config.ts) and hydrates it only for the PR pane. Where it
// is stored, it is only as fresh as the last walk. A review prompt that read the stored copy told the
// model "(no description provided)", so a finding the author answered in the description could never
// close on a teammate's machine. Every prompt that shows the reviewed PR's description resolves it
// here: GitHub's text now, through the host's peer read (the reader's token, rate limit pre-empted),
// else the stored copy. NEVER writes the column back (lean storage stays lean).
import type { AgentContext } from './agent-context.js';

export interface PrBodyTarget {
  owner: string;
  name: string;
  number: number;
  /** The stored copy: the answer when GitHub cannot be read. */
  body: string | null;
}

/**
 * The description as GitHub has it now ('' when the PR has none), or the stored copy when no read is
 * possible (no peer seam, the budget is low, GitHub failed). Never throws.
 */
export async function livePrBody(ctx: Pick<AgentContext, 'github' | 'log'>, accountId: number, pr: PrBodyTarget): Promise<string | null> {
  // `?.` on `github` too: a test's fake ctx may omit the whole seam.
  const make = ctx.github?.peerGithub;
  if (!make) return pr.body;
  try {
    return (await make(accountId).pr(pr.owner, pr.name, pr.number)).body;
  } catch (err) {
    ctx.log.warn(
      `pr ${pr.owner}/${pr.name}#${pr.number}: description not read from GitHub, the stored copy is used: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return pr.body;
  }
}

/** `pr` with its `body` replaced by `livePrBody`'s answer. */
export async function withLivePrBody<T extends PrBodyTarget>(ctx: Pick<AgentContext, 'github' | 'log'>, accountId: number, pr: T): Promise<T> {
  return { ...pr, body: await livePrBody(ctx, accountId, pr) };
}
