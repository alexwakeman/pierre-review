import type { FastifyInstance } from 'fastify';
import type { RepoCodeFileResponse, RepoCodeTreeResponse } from '@pierre-review/shared';
import { getBrowseRepo } from '../../db/repo-code.js';
import { getAccessToken } from '../../auth/account.js';
import { isSafeRepoPath } from '../../github/pr-file-content.js';
import { codeFileFor, codeTreeFor, CommitNotCachedError } from '../../repo-code/browse.js';
import { accountIdOf } from '../plugins/auth.js';

// THE REPO CODE TAB (docs/API.md § Repo code; repo-code/browse.ts): a repo's default branch, file
// by file, read from the reader's own clone when it has the commit, else from Ensemble's own clone
// cache. Nothing is stored in the database.
//
// Ownership: the repo row is read with the caller's accountId, so another account's repo is a 404
// before anything touches git. Both routes can reach GitHub (the first copy of a repository, a
// file body the blobless cache lacks), so both ride the `pr_detail` bucket (api/plugins/rate-limit.ts).

const idParamSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'integer' } },
  },
};

const fileSchema = {
  ...idParamSchema,
  querystring: {
    type: 'object',
    required: ['path', 'sha'],
    properties: {
      path: { type: 'string', minLength: 1, maxLength: 4096 },
      sha: { type: 'string', pattern: '^[0-9a-f]{40}([0-9a-f]{24})?$' },
    },
  },
};

export async function repoCodeRoutes(app: FastifyInstance): Promise<void> {
  // Every file on the default branch. `preparing` (202) while Ensemble copies the repository;
  // the SPA asks again. `failed` carries the sentence to show.
  app.get('/api/repos/:id/code/tree', { schema: idParamSchema }, async (req, reply) => {
    const { id } = req.params as { id: number };
    const accountId = accountIdOf(req);
    const repo = await getBrowseRepo(id, accountId);
    if (repo == null) {
      reply.status(404);
      return { error: 'NotFound', message: `Repo ${id} not found` };
    }
    const result: RepoCodeTreeResponse = await codeTreeFor(repo, () => getAccessToken(accountId));
    if (result.status === 'preparing') reply.status(202);
    return result;
  });

  // One file's text at a commit the tree named. Over ~1 MB, binary or absent → `refused`.
  app.get('/api/repos/:id/code/file', { schema: fileSchema }, async (req, reply) => {
    const { id } = req.params as { id: number };
    const { path, sha } = req.query as { path: string; sha: string };
    const accountId = accountIdOf(req);
    if (!isSafeRepoPath(path)) {
      reply.status(400);
      return { error: 'BadRequest', message: 'That is not a file path in this repository.' };
    }
    const repo = await getBrowseRepo(id, accountId);
    if (repo == null) {
      reply.status(404);
      return { error: 'NotFound', message: `Repo ${id} not found` };
    }
    try {
      const got = await codeFileFor(repo, sha, path, () => getAccessToken(accountId));
      const result: RepoCodeFileResponse = {
        path,
        sha,
        lines: got.kind === 'text' ? got.lines : null,
        refused: got.kind === 'text' ? null : got.kind,
        bytes: got.kind === 'missing' ? null : got.bytes,
      };
      return result;
    } catch (err) {
      if (err instanceof CommitNotCachedError) {
        reply.status(409);
        return { error: 'NotCached', message: 'This commit is no longer on this computer. Reload the file list.' };
      }
      reply.status(502);
      return { error: 'ReadFailed', message: 'Couldn’t read this file. Try again.' };
    }
  });
}
