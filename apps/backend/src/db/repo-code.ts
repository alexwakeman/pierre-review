import { and, eq } from 'drizzle-orm';
import { db, schema } from './client.js';
import type { BrowseRepo } from '../repo-code/browse.js';

/**
 * The repo as the Code tab needs it (api/routes/repo-code.ts), or null when THIS account has no
 * such repo (→ 404 before git is touched). Checked by `verify:isolation`.
 */
export async function getBrowseRepo(id: number, accountId: number): Promise<BrowseRepo | null> {
  const r = schema.repos;
  const [row] = await db
    .select({
      id: r.id,
      owner: r.owner,
      name: r.name,
      defaultBranch: r.defaultBranch,
      defaultBranchName: r.defaultBranchName,
      defaultBranchHeadSha: r.defaultBranchHeadSha,
    })
    .from(r)
    .where(and(eq(r.id, id), eq(r.accountId, accountId)))
    .limit(1)
    .execute();
  if (row == null) return null;
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    // The branch snapshot's name goes with its head sha; the activity sync's name is the fallback.
    branch: row.defaultBranchName ?? row.defaultBranch ?? null,
    storedSha: row.defaultBranchHeadSha ?? null,
  };
}
