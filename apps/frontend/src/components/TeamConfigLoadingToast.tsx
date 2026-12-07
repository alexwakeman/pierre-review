import { useTeamConfigLoading } from '../hooks/useTeamConfig.js';
import { useFilters } from '../store/filters.js';
import { useSettingsModal } from '../store/settingsModal.js';
import { HeaderToast, ToastLineButton, ToastList, ToastRow } from './HeaderToasts.js';
import { RepoIcon } from './Icons.js';

// THE TEAM CONFIG'S REPOSITORIES LOADING (docs/TEAM-CONFIG.md § Loading): one circle in the ONE toast cluster
// while a workspace a team config created or topped up still has repositories on their way. The reader can
// keep using the app; the full list, with each repository's state and Retry, is in Settings → Team config.
export function TeamConfigLoadingToast(): JSX.Element | null {
  const { data } = useTeamConfigLoading();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const workspaceId = useFilters((s) => s.workspaceId);
  const setWorkspace = useFilters((s) => s.setWorkspace);
  const loading = data?.workspaces ?? [];
  if (loading.length === 0) return null;
  const ready = loading.reduce((n, w) => n + w.ready, 0);
  const total = loading.reduce((n, w) => n + w.total, 0);
  const first = loading[0]!;
  const show = (ws: number) => {
    if (ws !== workspaceId) setWorkspace(ws, null);
    openSettings('team-config');
  };
  return (
    <HeaderToast
      testId="team-config-loading-toast"
      tone="sync"
      icon={<RepoIcon size={13} />}
      label={loading.length === 1 ? `Loading ${first.name}` : 'Loading workspaces'}
      summary={`${ready} of ${total} repos ready`}
      progress={{ value: total === 0 ? 0 : Math.round((ready / total) * 100), label: 'Repositories ready' }}
      action={<ToastLineButton onClick={() => show(first.workspaceId)}>Show</ToastLineButton>}
    >
      {loading.length > 1 && (
        <ToastList>
          {loading.map((w) => (
            <ToastRow key={w.workspaceId}>
              <button type="button" className="hit text-ui-ink underline" onClick={() => show(w.workspaceId)}>
                {w.name}: {w.ready} of {w.total} ready
              </button>
            </ToastRow>
          ))}
        </ToastList>
      )}
    </HeaderToast>
  );
}
