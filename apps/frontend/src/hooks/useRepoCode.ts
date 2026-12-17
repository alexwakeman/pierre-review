import { useQuery } from '@tanstack/react-query';
import type { RepoCodeFileResponse, RepoCodeTreeResponse } from '@pierre-review/shared';
import { api } from '../api/client.js';
import { DETAIL_GC_TIME } from './usePr.js';

// A repo's Code tab (components/Activity/RepoCodeView.tsx; docs/API.md § Repo code).
//
// The LISTING is asked for only while the tab is on screen. While the server copies the repository
// it answers `preparing`, and the query asks again every few seconds until the answer changes.
// A FILE is read only on the reader's click and keyed on (repo, commit, path): a file at a commit
// never changes, so it is never refetched.

/** How often a `preparing` listing is asked for again. */
export const REPO_CODE_PREPARING_POLL_MS = 3_000;

export function useRepoCodeTree(repoId: number) {
  return useQuery<RepoCodeTreeResponse>({
    queryKey: ['repo-code-tree', repoId],
    queryFn: () => api.repoCodeTree(repoId),
    // The synced head moves with the default branch; a few minutes old is fine for browsing.
    staleTime: 5 * 60_000,
    gcTime: DETAIL_GC_TIME,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (q.state.data?.status === 'preparing' ? REPO_CODE_PREPARING_POLL_MS : false),
  });
}

export function useRepoCodeFile(repoId: number, sha: string | null, path: string | null) {
  return useQuery<RepoCodeFileResponse>({
    queryKey: ['repo-code-file', repoId, sha, path],
    queryFn: () => api.repoCodeFile(repoId, path as string, sha as string),
    enabled: sha != null && path != null,
    staleTime: Infinity,
    gcTime: DETAIL_GC_TIME,
    retry: false,
  });
}
