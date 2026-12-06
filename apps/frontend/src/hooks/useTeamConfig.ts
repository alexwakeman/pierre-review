import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TeamConfigApplyBody, TeamConfigResponse } from '@pierre-review/shared';
import { api } from '../api/client.js';

// THE TEAM CONFIG (docs/TEAM-CONFIG.md): a workspace defined by a file on GitHub. The state is DB only on the
// server; it polls every few seconds only while repositories load. A licence write invalidates it.
const key = (workspaceId: number | null) => ['team-config', `ws:${workspaceId ?? 'none'}`] as const;
const POLL_MS = 4_000;

export function useTeamConfig(workspaceId: number | null) {
  return useQuery({
    queryKey: key(workspaceId),
    queryFn: () => api.teamConfig(workspaceId!),
    enabled: workspaceId != null,
    staleTime: 60_000,
    refetchInterval: (q) => (q.state.data?.config?.loading != null ? POLL_MS : false),
  });
}

/** Every workspace still loading repositories (the toast). One read at boot; polls only while loading. */
export function useTeamConfigLoading() {
  return useQuery({
    queryKey: ['team-config', 'loading'],
    queryFn: () => api.teamConfigLoading(),
    staleTime: 30_000,
    refetchInterval: (q) => ((q.state.data?.workspaces.length ?? 0) > 0 ? POLL_MS : false),
  });
}

/** A write that changed settings, workspaces or repositories: refetch everything (the answer is cached first). */
function useAfterWrite() {
  const qc = useQueryClient();
  return (state: TeamConfigResponse) => {
    qc.setQueryData(key(state.workspaceId), state);
    void qc.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === 'team-config' && q.queryKey[1] === `ws:${state.workspaceId}`) });
  };
}

export function useApplyTeamConfig() {
  const after = useAfterWrite();
  return useMutation({
    mutationFn: (body: TeamConfigApplyBody) => api.applyTeamConfig(body),
    onSuccess: (data) => after(data.state),
  });
}

export function useAcceptTeamConfig(workspaceId: number | null) {
  const after = useAfterWrite();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (seenHash: string) => api.acceptTeamConfig(workspaceId!, { seenHash }),
    onSuccess: (data) => after(data.state),
    // A newer version was read meanwhile (409): show its changes before accepting again.
    onError: () => void qc.invalidateQueries({ queryKey: key(workspaceId) }),
  });
}

/** Check now, Retry, Move here, Unlink: each answers with the new state. */
export function useTeamConfigAction<A>(workspaceId: number | null, fn: (workspaceId: number, arg: A) => Promise<TeamConfigResponse>) {
  const after = useAfterWrite();
  return useMutation({
    mutationFn: (arg: A) => fn(workspaceId!, arg),
    onSuccess: after,
  });
}
