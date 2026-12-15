import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CriterionConfirmationsResponse } from '@pierre-review/shared';
import { api } from '../api/client.js';

// "CONFIRMED BY HAND" (docs/FRONTEND.md § The story view → Confirmed by hand; docs/API.md § Criterion
// confirmations). Keyed by the story check run the view shows; the run fixes the workspace and the ticket, so
// no `ws:` segment is needed. DB only. A write sets the run's answer and drops every other run's copy (another
// run of the same ticket reads the same rows).

const KEY = 'criterion-confirmations';
export const criterionConfirmationsKey = (runId: number): readonly unknown[] => [KEY, runId];

export function useCriterionConfirmations(runId: number | null) {
  return useQuery<CriterionConfirmationsResponse>({
    queryKey: criterionConfirmationsKey(runId ?? 0),
    queryFn: () => api.criterionConfirmations(runId as number),
    enabled: runId != null,
  });
}

export function useCriterionConfirmationWrite(runId: number | null) {
  const qc = useQueryClient();
  const settle = (data: CriterionConfirmationsResponse) => {
    qc.setQueryData(criterionConfirmationsKey(data.ticketReviewId), data);
    void qc.invalidateQueries({ queryKey: [KEY], predicate: (q) => q.queryKey[1] !== data.ticketReviewId });
    // The PR view's Ticket tab counts hand confirmations (`PrCriteriaCheck.handConfirmed`): read the open
    // PRs again so its count and mark follow.
    void qc.invalidateQueries({ queryKey: ['pr'] });
  };
  const confirm = useMutation({
    mutationFn: (ref: string) => api.confirmCriterion(runId as number, ref),
    onSuccess: settle,
  });
  const withdraw = useMutation({
    mutationFn: (v: { confirmationId: number; ref: string }) => api.withdrawCriterionConfirmation(runId as number, v.confirmationId),
    onSuccess: settle,
    // A 404 means it is already gone: read the list again.
    onError: () => void qc.invalidateQueries({ queryKey: criterionConfirmationsKey(runId ?? 0) }),
  });
  return { confirm, withdraw };
}
