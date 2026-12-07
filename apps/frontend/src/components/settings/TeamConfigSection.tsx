import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  TEAM_CONFIG_REPO_PATH,
  type TeamConfigExportPrBody,
  type TeamConfigExportResponse,
  type TeamConfigPreviewResponse,
  type TeamConfigRepoProgress,
  type TeamConfigResponse,
} from '@pierre-review/shared';
import { api, ApiError, TeamConfigFileError } from '../../api/client.js';
import { useLicenceAction, useLicenceStatus } from '../../hooks/useLicence.js';
import { useAcceptTeamConfig, useApplyTeamConfig, useTeamConfig, useTeamConfigAction } from '../../hooks/useTeamConfig.js';
import { relativeTime, safeExternalUrl } from '../../lib/ui.js';
import { useFilters } from '../../store/filters.js';
import { useSettingsModal } from '../../store/settingsModal.js';
import { InfoButton } from '../InfoModal.js';
import { Button, Select } from '../ui/index.js';
import { CheckInput, inputCls, SectionShell } from './ui.js';
import { ScopePendingSection, useSettingsWorkspace } from './workspaceScope.js';

// SETTINGS → TEAM CONFIG (docs/TEAM-CONFIG.md): a workspace defined by one JSON file on GitHub. Paste the
// file's link, look at what it will do, Apply: Ensemble creates the workspace (or tops up the one with the
// same link or name), adds its repositories and sets its settings. Then the repositories load, each with its
// state, and the bottom-right toast counts them.
// ⚠ STARTING SETTINGS: each person may change any of them afterwards. A newer version of the file is listed
//   as changes: switch-offs apply at once, the rest waits for Accept. Repositories are never removed.
// ⚠ Repositories in another workspace move only when ticked here.
// ⚠ An organisation feature: a licence key or the 30-day evaluation. Settings already applied stay.

const EXAMPLE = `{
  "version": 2,
  "workspace": {
    "name": "Payments",
    "repos": ["acme/payments-api", "acme/payments-web",
              { "repo": "acme/shared-ui", "external": true }]
  },
  "auto_review": { "enabled": true },
  "auto_post": { "enabled": true, "scope": "mine" },
  "review": { "effort": "high" },
  "dependencies": { "auto_merge": true, "max_level": "minor" },
  "tracker": { "kind": "jira", "site": "https://acme.atlassian.net",
               "project_keys": ["PAY"] },
  "related_repos": { "acme/payments-web": ["acme/payments-api"] },
  "reporting": { "working_hours": { "time_zone": "Europe/London",
                 "days": [1, 2, 3, 4, 5], "start": "09:00", "end": "17:30" } },
  "bots": [{ "login": "coderabbitai[bot]", "role": "review", "monthly_usd": 24 }],
  "note": "Agreed by the payments team."
}`;

const KEYS: [string, string][] = [
  ['workspace', 'its name and repositories. "external": true for a repository the team reads but does not own.'],
  ['auto_review', 'enabled, auto_fix, diagrams, story_checks_all_repos.'],
  ['auto_post', 'enabled, scope, kinds, auto_verdict, resolve_own_threads, approve_impact, approve_leftovers.'],
  ['auto_fix', 'include, auto_push.'],
  ['review', 'effort: low, medium, high, xhigh or max.'],
  ['dependencies', 'auto_merge, auto_approve, resolve_conflicts, ai_fix, max_level, security_only, ecosystems, trusted_bots.'],
  ['tracker', 'kind, site, project_keys, match_scope. Never a token.'],
  ['related_repos', 'reviews of a repository also read the listed ones.'],
  ['reporting', 'working_hours, wait_budgets, sprint, comparison, hourly_cost_usd, chronology.'],
  ['sandbox', 'allowed_hosts.'],
  ['reference_docs', 'in_review, urls.'],
  ['bots', 'login, automated, role, kind, label, monthly_usd, cost_model.'],
];

function Info(): JSX.Element {
  return (
    <InfoButton title="Team config">
      <p>
        One JSON file, anywhere on GitHub, defines a workspace: its name, its repositories and its settings. Paste the
        link to the file. Ensemble reads it with your GitHub login.
      </p>
      <p className="mt-2">
        Apply creates the workspace, or tops up the one already linked to this file, or the one with the same name.
        Repositories are only ever added. A repository in another workspace moves only if you tick it.
      </p>
      <p className="mt-2">
        The settings are starting settings: you can change any of them afterwards. When the file changes, Ensemble lists
        the changes. A change that switches something off applies at once. Anything else waits for you to accept it.
        Ensemble checks the file when its repository syncs, else every 15 minutes. A link to a commit never changes.
      </p>
      <p className="mt-2">
        The file never holds which AI runs (Claude or Codex), a model, a sign-in, a token, the spend budget, or your My
        Turn mutes. The review effort is in it.
      </p>
      <pre className="mt-2 overflow-x-auto rounded-ui bg-ui-raise p-2 font-mono text-meta">{EXAMPLE}</pre>
      <ul className="mt-2 space-y-1">
        {KEYS.map(([k, v]) => (
          <li key={k}>
            <code>{k}</code>: {v}
          </li>
        ))}
      </ul>
      <p className="mt-2">
        A file with a mistake is not applied at all, and this page lists every problem. A version 1 file (the old{' '}
        <code>.ensemble/policy.json</code>) still loads: its switch-offs apply to the current workspace. A team config
        needs a licence key or the 30-day evaluation.
      </p>
    </InfoButton>
  );
}

const STATE_WORDS: Record<TeamConfigRepoProgress['state'], string> = {
  waiting: 'Waiting',
  adding: 'Adding',
  first_sync: 'First sync',
  backfilling: 'Ready · loading history',
  paused: 'Paused',
  ready: 'Ready',
  failed: 'Failed',
  no_access: 'No access',
  elsewhere: 'In another workspace',
};

function repoLine(r: TeamConfigRepoProgress): string {
  if (r.state === 'paused') return r.resumeAt != null ? `Paused for GitHub’s rate limit, resumes ${new Date(r.resumeAt).toLocaleTimeString()}` : 'Paused for GitHub’s rate limit';
  if ((r.state === 'first_sync' || r.state === 'backfilling') && r.percent != null) return `${STATE_WORDS[r.state]} · ${Math.round(r.percent)}%`;
  return STATE_WORDS[r.state];
}

function RepoProgress({ workspaceId, data }: { workspaceId: number; data: NonNullable<TeamConfigResponse['config']> }): JSX.Element {
  const retry = useTeamConfigAction(workspaceId, (ws, _: void) => api.retryTeamConfig(ws));
  const move = useTeamConfigAction(workspaceId, (ws, repoId: number) => api.moveTeamConfigRepo(ws, repoId));
  const failed = data.repos.some((r) => r.state === 'failed' || r.state === 'no_access');
  return (
    <div data-testid="team-config-repos">
      <p className="text-body font-semibold text-ui-ink">
        Repositories
        {data.loading != null && (
          <span className="ml-2 font-normal text-ui-mute">
            {data.loading.ready} of {data.loading.total} ready
          </span>
        )}
      </p>
      <ul className="mt-1 space-y-1">
        {data.repos.map((r) => (
          <li key={r.repo} className="flex flex-wrap items-center gap-2 text-body" data-testid="team-config-repo">
            <span className="text-ui-ink">{r.repo}</span>
            {r.mode === 'external' && <span className="text-meta text-ui-mute">External</span>}
            <span className={r.state === 'failed' || r.state === 'no_access' ? 'text-ui-danger' : 'text-ui-mute'}>{repoLine(r)}</span>
            {r.message != null && <span className="text-meta text-ui-mute">{r.message}</span>}
            {r.state === 'elsewhere' && r.repoId != null && (
              <Button size="sm" disabled={move.isPending} onClick={() => move.mutate(r.repoId!)}>
                Move here
              </Button>
            )}
          </li>
        ))}
      </ul>
      {failed && (
        <Button className="mt-2" busy={retry.isPending} onClick={() => retry.mutate(undefined)}>
          Retry
        </Button>
      )}
      {data.notInConfig.length > 0 && (
        <p className="mt-2 text-meta text-ui-mute">
          Not in the config, kept here: {data.notInConfig.map((r) => r.repo).join(', ')}.
        </p>
      )}
    </div>
  );
}

function Linked({ workspaceId, data, licensed }: { workspaceId: number; data: NonNullable<TeamConfigResponse['config']>; licensed: boolean }): JSX.Element {
  const accept = useAcceptTeamConfig(workspaceId);
  const check = useTeamConfigAction(workspaceId, (ws, _: void) => api.checkTeamConfig(ws));
  const unlink = useTeamConfigAction(workspaceId, (ws, _: void) => api.unlinkTeamConfig(ws));
  const href = safeExternalUrl(data.source.url);
  const pinned = data.source.refKind === 'commit';
  return (
    <div className="space-y-3 rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-config-linked">
      <div>
        <p className="text-body text-ui-ink">
          From{' '}
          {href != null ? (
            <a href={href} target="_blank" rel="noreferrer" className="hit underline">
              {data.source.owner}/{data.source.repo}/{data.source.path}
            </a>
          ) : (
            `${data.source.owner}/${data.source.repo}/${data.source.path}`
          )}{' '}
          <span className="text-ui-mute">{pinned ? `at commit ${data.source.ref.slice(0, 7)}` : `on ${data.source.ref}`}</span>
        </p>
        <p className="text-meta text-ui-mute">
          Applied {relativeTime(data.appliedAt)}
          {data.checkedAt != null && !pinned && ` · checked ${relativeTime(data.checkedAt)}`}
        </p>
        {data.note != null && data.note.trim() !== '' && <p className="mt-1 text-body text-ui-mute">{data.note}</p>}
        {data.checkError != null && (
          <p role="alert" className="mt-1 text-body text-ui-danger">
            {data.checkError}
          </p>
        )}
      </div>

      {data.autoApplied.length > 0 && (
        <div>
          <p className="text-body font-semibold text-ui-ink">The newest version switched these off</p>
          <ul className="list-disc space-y-0.5 pl-5 text-body text-ui-ink">
            {data.autoApplied.map((c) => (
              <li key={c.key}>{c.words}</li>
            ))}
          </ul>
        </div>
      )}
      {data.pending.length > 0 && data.seenHash != null && (
        <div data-testid="team-config-pending">
          <p className="text-body font-semibold text-ui-ink">The file changed. Accept to apply:</p>
          <ul className="list-disc space-y-0.5 pl-5 text-body text-ui-ink">
            {data.pending.map((c) => (
              <li key={c.key}>{c.words}</li>
            ))}
          </ul>
          <Button className="mt-2" variant="primary" busy={accept.isPending} disabled={!licensed} onClick={() => accept.mutate(data.seenHash!)}>
            Accept
          </Button>
          {accept.isError && (
            <p role="alert" className="text-body text-ui-danger">
              The file changed again, or Ensemble could not save. Read the changes and try again.
            </p>
          )}
          {accept.data != null && accept.data.problems.length > 0 && <Problems problems={accept.data.problems} />}
        </div>
      )}

      <RepoProgress workspaceId={workspaceId} data={data} />

      <div className="flex flex-wrap gap-2">
        {!pinned && (
          <Button busy={check.isPending} disabled={!licensed} onClick={() => check.mutate(undefined)}>
            Check now
          </Button>
        )}
        <Button disabled={unlink.isPending} onClick={() => unlink.mutate(undefined)}>
          Unlink
        </Button>
      </div>
      <p className="text-meta text-ui-faint">Unlink stops the checks. The workspace, its repositories and its settings stay.</p>
    </div>
  );
}

function Problems({ problems }: { problems: string[] }): JSX.Element {
  return (
    <ul role="alert" className="mt-1 list-disc space-y-0.5 pl-5 text-body text-ui-danger">
      {problems.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

function Preview({ preview, onDone }: { preview: TeamConfigPreviewResponse; onDone: (workspaceId: number) => void }): JSX.Element {
  const [moves, setMoves] = useState<Set<number>>(new Set());
  const apply = useApplyTeamConfig();
  const { workspace, repos } = preview;
  const toggle = (id: number) => setMoves((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const go = () =>
    apply.mutate(
      { url: preview.source.url, fileHash: preview.fileHash, moveRepoIds: [...moves], ...(workspace.workspaceId != null ? { workspaceId: workspace.workspaceId } : {}) },
      { onSuccess: (d) => (d.problems.length === 0 ? onDone(d.state.workspaceId) : undefined) },
    );
  return (
    <div className="space-y-3 rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-config-preview">
      <p className="text-body font-semibold text-ui-ink">
        {workspace.action === 'create' ? `Creates the workspace ${workspace.name}.` : `Updates the workspace ${workspace.name}.`}
      </p>
      {preview.note != null && <p className="text-body text-ui-mute">{preview.note}</p>}
      {repos.toAdd.length > 0 && <p className="text-body text-ui-ink">Adds {repos.toAdd.join(', ')}.</p>}
      {repos.externalElsewhere.length > 0 && <p className="text-body text-ui-ink">Adds as External: {repos.externalElsewhere.join(', ')}.</p>}
      {repos.alreadyHere.length > 0 && <p className="text-body text-ui-mute">Already here: {repos.alreadyHere.join(', ')}.</p>}
      {repos.toMove.length > 0 && (
        <fieldset className="space-y-1" data-testid="team-config-moves">
          <legend className="text-body text-ui-ink">In another workspace. Tick the ones to move here:</legend>
          {repos.toMove.map((m) => (
            <label key={m.repoId} className="flex items-center gap-2 text-body">
              <CheckInput checked={moves.has(m.repoId)} onChange={() => toggle(m.repoId)} />
              {m.repo} <span className="text-ui-mute">from {m.fromWorkspace}</span>
            </label>
          ))}
          <Button size="sm" onClick={() => setMoves(new Set(repos.toMove.map((m) => m.repoId)))}>
            Move all
          </Button>
        </fieldset>
      )}
      {preview.settings.length > 0 ? (
        <div>
          <p className="text-body text-ui-ink">Settings (you can change any of them afterwards):</p>
          <ul className="list-disc space-y-0.5 pl-5 text-body text-ui-ink">
            {preview.settings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-body text-ui-mute">No settings change.</p>
      )}
      <Button variant="primary" busy={apply.isPending} onClick={go}>
        Apply
      </Button>
      {apply.isError && (
        <p role="alert" className="text-body text-ui-danger">
          {apply.error instanceof Error ? apply.error.message : 'Ensemble could not apply the file.'}
        </p>
      )}
      {apply.data != null && apply.data.problems.length > 0 && <Problems problems={apply.data.problems} />}
    </div>
  );
}

function Load({ workspaceId }: { workspaceId: number }): JSX.Element {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<TeamConfigPreviewResponse | null>(null);
  const [error, setError] = useState<{ message: string; errors: string[] } | null>(null);
  const setWorkspace = useFilters((s) => s.setWorkspace);
  const read = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await api.previewTeamConfig({ url: url.trim(), workspaceId }));
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : 'Ensemble could not read the file.', errors: e instanceof TeamConfigFileError ? e.errors : [] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2" data-testid="team-config-load">
      <label className="flex flex-col gap-1 text-body">
        <span className="text-meta font-medium text-ui-mute">Link to the file on GitHub</span>
        <input
          className={inputCls}
          type="url"
          value={url}
          placeholder="https://github.com/acme/platform/blob/main/ensemble/team.json"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <Button busy={busy} disabled={url.trim() === ''} onClick={() => void read()}>
        Preview
      </Button>
      {error != null && (
        <div role="alert" className="text-body text-ui-danger">
          <p>{error.message}</p>
          {error.errors.length > 0 && <Problems problems={error.errors} />}
        </div>
      )}
      {preview != null && (
        <Preview
          preview={preview}
          onDone={(ws) => {
            setPreview(null);
            setUrl('');
            if (ws !== workspaceId) setWorkspace(ws, null);
          }}
        />
      )}
    </div>
  );
}

/** EXPORT: this workspace as a team config file, fetched on the press. Copy it, download it, or raise a pull
 *  request that adds it as `.ensemble/workspace.json` to one of the workspace's repositories. */
function ExportConfig({ workspaceId, linkedRepo }: { workspaceId: number; linkedRepo: string | null }): JSX.Element {
  const [exported, setExported] = useState<TeamConfigExportResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [repoId, setRepoId] = useState<string | null>(null);
  const load = async (): Promise<void> => {
    setFailed(false);
    setCopied(false);
    try {
      const e = await api.exportTeamConfig(workspaceId);
      setExported(e);
      // The repository the workspace's linked file lives in, when it is here; else the first one.
      const pick = e.repos.find((r) => r.repo.toLowerCase() === linkedRepo?.toLowerCase()) ?? e.repos[0];
      setRepoId((was) => (was != null && e.repos.some((r) => String(r.repoId) === was) ? was : pick != null ? String(pick.repoId) : null));
    } catch {
      setFailed(true);
    }
  };
  const raise = useMutation({
    mutationFn: (body: TeamConfigExportPrBody) => api.raiseTeamConfigPr(workspaceId, body),
    // The settings changed since the export: show the new file before raising again.
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'Changed') void load();
    },
  });
  const text = exported?.json ?? null;
  const download = (): void => {
    if (text == null) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'workspace.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  const done = raise.data;
  const prUrl = done != null ? safeExternalUrl(done.url) : null;
  return (
    <div className="space-y-2" data-testid="team-config-export">
      <Button onClick={() => void load()}>Export this workspace</Button>
      {failed && (
        <p role="alert" className="text-body text-ui-danger">
          Ensemble could not build the file. Try again.
        </p>
      )}
      {exported != null && text != null && (
        <>
          <pre className="max-h-64 overflow-auto rounded-ui bg-ui-raise p-2 font-mono text-meta" data-testid="team-config-export-json">
            {text}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button onClick={download}>Download</Button>
          </div>
          <div className="space-y-2 rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-config-export-pr">
            <div className="flex items-start gap-1">
              <p className="text-body text-ui-ink">
                Raise a pull request that adds this file as <code>{TEAM_CONFIG_REPO_PATH}</code>.
              </p>
              <InfoButton title="Raise a pull request">
                <p>
                  Ensemble makes a new branch off the repository’s default branch, commits this file as{' '}
                  <code>{TEAM_CONFIG_REPO_PATH}</code> and opens a pull request, with your GitHub login. Nothing is
                  merged. When it merges, your team pastes the file’s link in Settings → Team config.
                </p>
              </InfoButton>
            </div>
            {exported.repos.length === 0 ? (
              <p className="text-meta text-ui-mute">Add a repository to this workspace first.</p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  label="Repository"
                  size="sm"
                  value={repoId}
                  onChange={(v) => {
                    setRepoId(v);
                    raise.reset();
                  }}
                  options={exported.repos.map((r) => ({ value: String(r.repoId), label: r.external ? `${r.repo} (External)` : r.repo }))}
                />
                <Button
                  disabled={repoId == null || raise.isPending}
                  onClick={() => repoId != null && raise.mutate({ repoId: Number(repoId), fileHash: exported.fileHash })}
                >
                  {raise.isPending ? 'Raising…' : 'Raise a pull request'}
                </Button>
              </div>
            )}
            {raise.isError && (
              <p role="alert" className="text-body text-ui-danger">
                {raise.error instanceof ApiError && raise.error.code === 'Changed'
                  ? 'The settings changed since the export. Check the file above, then raise the pull request again.'
                  : raise.error.message}
              </p>
            )}
            {done != null && (
              <div className="space-y-1 text-body text-ui-ink" data-testid="team-config-export-pr-done">
                <p>
                  {done.existing ? 'Already open: ' : 'Opened '}
                  {prUrl != null ? (
                    <a className="hit underline" href={prUrl} target="_blank" rel="noreferrer">
                      pull request #{done.number}
                    </a>
                  ) : (
                    <>pull request #{done.number}</>
                  )}{' '}
                  in {done.repo}.
                </p>
                <p className="break-all text-meta text-ui-mute">When it merges, share this link: {done.linkAfterMerge}</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function TeamConfigSection(): JSX.Element {
  const { workspaceId } = useSettingsWorkspace();
  const q = useTeamConfig(workspaceId);
  const licence = useLicenceStatus();
  const evaluate = useLicenceAction((_: void) => api.startLicenceEvaluation());
  const openSettings = useSettingsModal((s) => s.openSettings);

  if (workspaceId == null || q.data == null) return <ScopePendingSection title="Team config" failed={q.isError} />;
  const data = q.data;
  const canEvaluate = licence.data?.reminder.canEvaluate === true;

  return (
    <SectionShell title="Team config" desc="A workspace and its settings, from one file on GitHub." info={<Info />}>
      {!data.licensed && (
        <div className="rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-config-no-licence">
          <p className="text-body text-ui-ink">A team config needs a licence key.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={() => openSettings('licence')}>Enter a key</Button>
            {canEvaluate && (
              <Button disabled={evaluate.isPending} onClick={() => evaluate.mutate(undefined)}>
                Start the 30-day evaluation
              </Button>
            )}
          </div>
        </div>
      )}
      {data.config != null && <Linked workspaceId={workspaceId} data={data.config} licensed={data.licensed} />}
      {data.licensed && <Load workspaceId={workspaceId} />}
      <ExportConfig workspaceId={workspaceId} linkedRepo={data.config != null ? `${data.config.source.owner}/${data.config.source.repo}` : null} />
    </SectionShell>
  );
}
