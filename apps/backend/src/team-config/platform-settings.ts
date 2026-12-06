// The platform's per-workspace reading settings (sprint cadence, comparison window, hourly cost), for the
// team config. They live in the platform's `pro_workspace_settings` and are written only through its own
// store, which needs the platform's context: `bindPlatform` registers this pair at boot. Null before then
// (and in tests that do not bind it): the team config then skips those three settings and says so.
import type { WorkspaceProSettings, WorkspaceProSettingsUpdate } from '@pierre-review/shared';

export interface TeamConfigPlatformSettings {
  read(accountId: number, workspaceId: number): Promise<WorkspaceProSettings>;
  write(accountId: number, workspaceId: number, patch: WorkspaceProSettingsUpdate): Promise<unknown>;
}

let registered: TeamConfigPlatformSettings | null = null;

export function registerTeamConfigPlatformSettings(s: TeamConfigPlatformSettings | null): void {
  registered = s;
}

export function teamConfigPlatformSettings(): TeamConfigPlatformSettings | null {
  return registered;
}
