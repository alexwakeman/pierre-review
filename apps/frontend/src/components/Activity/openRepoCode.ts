import { useFilters } from '../../store/filters.js';
import { goTo } from '../shell/nav.js';

/**
 * Open a repository page's Code tab at `path` (docs/FRONTEND.md § The Code tab). From a PR's
 * Changes tab: the whole file, as it is on the default branch. A path the branch does not have
 * opens the README instead, and the tab says so (RepoCodeView).
 *
 * `repoWorkspaceId` is the repository's workspace, when known: the page shows only the current
 * workspace's repositories, so a repository elsewhere switches the workspace first (as PrDetail's
 * "Show in Activity feed" does).
 */
export function openRepoCode(repoId: number, path: string, repoWorkspaceId: number | null): void {
  const f = useFilters.getState();
  if (repoWorkspaceId != null && repoWorkspaceId !== f.workspaceId) f.setWorkspace(repoWorkspaceId, null);
  f.setRepoCodePath(repoId, path);
  f.setRepoConsoleTab(repoId, 'code');
  goTo(repoId);
}
