import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeTeamPolicy, restrictiveTeamPolicy, TEAM_POLICY_PATH, type RepoTeamPolicy, type TeamPolicyResponse } from '@pierre-review/shared';
import { api } from '../../api/client.js';
import { useLicenceAction, useLicenceStatus } from '../../hooks/useLicence.js';
import { useAcceptTeamPolicy, useSetTeamPolicyClash, useTeamPolicy } from '../../hooks/useTeamPolicy.js';
import { useSettingsModal } from '../../store/settingsModal.js';
import { InfoButton } from '../InfoModal.js';
import { Button } from '../ui/index.js';
import { RadioInput, SectionShell } from './ui.js';
import { ScopePendingSection, useSettingsWorkspace } from './workspaceScope.js';

// SETTINGS → TEAM POLICY (docs/TEAM-POLICY.md): the rules and settings a team commits to each repository, as
// this copy read them, and whether this copy applies them. The file lives in the repository, so changing it
// is a pull request, reviewed like any other change.
// ⚠ VERSION 2: switching OFF applies at once; switching ON or setting a value comes only from the workspace's
// TEAM RULES repository, and only after the reader presses Accept on THAT file, with every change listed.
// "Export as team config" builds a file from this workspace's settings (never a token or anything personal).
//
// ⚠ An organisation feature: applied only with a valid licence key or during the 30-day evaluation.
// Without one, the page SAYS the rules are not applied (never a silent no-op).

const EXAMPLE = `{
  "version": 2,
  "automation": {
    "auto_review": true,
    "auto_push": false
  },
  "ai": { "approve": false },
  "review": { "effort": "high" },
  "related_repos": { "acme/web": ["acme/api"] },
  "tracker": { "kind": "jira", "site": "https://acme.atlassian.net", "project_keys": ["WEB"] },
  "note": "Agreed by the platform team, March 2027."
}`;

const RULES: [string, string][] = [
  ['automation.auto_review', 'Ensemble starts reviews by itself.'],
  ['automation.auto_post', 'AI reviews are posted automatically.'],
  ['automation.auto_verdict', 'an auto-posted review may approve or ask for changes.'],
  ['automation.auto_fix', 'automatic AI Fix.'],
  ['automation.auto_push', 'a clean automatic fix is pushed.'],
  ['automation.auto_resolve', 'Ensemble resolves its own threads when addressed.'],
  ['automation.dependencies', 'false: no dependency automation.'],
  ['dependencies.auto_merge, auto_approve, resolve_conflicts, ai_fix', 'the dependency switches.'],
  ['dependencies.trusted_bots', 'only these bots’ PRs get dependency automation.'],
  ['ai.approve', 'false: an AI review never approves; it comments instead.'],
  ['review.effort', 'low, medium, high, xhigh or max.'],
  ['related_repos', 'reviews of a repository also read the listed ones.'],
  ['tracker', 'the issue tracker: kind, site and project keys. Never a token.'],
  ['note', 'text shown here, for the reason behind the rules.'],
];

function Info(): JSX.Element {
  return (
    <InfoButton title="Team policy">
      <p>
        Commit a file named <code>{TEAM_POLICY_PATH}</code> to a repository’s default branch. Every copy of Ensemble that syncs the
        repository reads it and applies it to that repository’s pull requests.
      </p>
      <p className="mt-2">
        Each key is <code>true</code>, <code>false</code> or a value. A missing key leaves each person’s own setting. A{' '}
        <code>false</code>, or a lower effort, applies at once. Anything that switches on or sets a value comes only from
        the team rules repository you pick here, and only after you accept that file. A changed file asks again.
      </p>
      <p className="mt-2">
        The file never holds a sign-in, a token, the spend budget, which AI provider runs, or your My Turn mutes. The
        spend budget stays the limit.
      </p>
      <pre className="mt-2 overflow-x-auto rounded-ui bg-ui-raise p-2 font-mono text-meta">{EXAMPLE}</pre>
      <ul className="mt-2 space-y-1">
        {RULES.map(([k, v]) => (
          <li key={k}>
            <code>{k}</code>: {v}
          </li>
        ))}
      </ul>
      <p className="mt-2">
        Each pull request follows its own repository’s <code>false</code> rules. Work that touches several
        repositories at once, such as Implement story’s push, takes the strictest rule from each, plus the team
        rules. A <code>false</code> always wins.
      </p>
      <p className="mt-2">
        A file with a mistake is not applied at all, and this page lists the problems. Version 1 files still work,
        and only switch things off. Team policies need a licence key or the 30-day evaluation on each copy of
        Ensemble.
      </p>
    </InfoButton>
  );
}

function RepoPolicy({ r }: { r: RepoTeamPolicy }): JSX.Element {
  return (
    <li className="rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-policy-repo">
      <p className="text-body font-semibold text-ui-ink">{r.repo}</p>
      {r.state === 'ok' ? (
        <>
          {r.rules.length === 0 ? (
            <p className="text-body text-ui-mute">No rules: everything is left to each person’s settings.</p>
          ) : (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-body text-ui-ink">
              {r.rules.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {r.policy?.note != null && r.policy.note.trim() !== '' && <p className="mt-1 text-body text-ui-mute">{r.policy.note}</p>}
        </>
      ) : (
        <>
          <p className="text-body text-ui-danger">Not applied: the file has problems.</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-body text-ui-danger">
            {r.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </>
      )}
      {r.commitOid != null && <p className="mt-1 text-meta text-ui-mute">Read at commit {r.commitOid.slice(0, 7)}.</p>}
    </li>
  );
}

/**
 * WHEN REPOSITORIES' RULES DIFFER: the workspace (a team) picks the policy for work that spans
 * repositories — Implement story's push today: the strictest rule from each, plus the chosen repo's rules.
 * ⚠ It can only tighten, never loosen a rule an involved repository sets. Shown once two or more repositories have a valid policy.
 */
function ClashChoice({
  workspaceId,
  repos,
  clash,
}: {
  workspaceId: number;
  repos: RepoTeamPolicy[];
  clash: { repoId: number | null; repo: string | null; usable: boolean };
}): JSX.Element {
  const save = useSetTeamPolicyClash(workspaceId);
  const options: { repoId: number | null; label: string }[] = [
    { repoId: null, label: 'None' },
    ...repos.map((r) => ({ repoId: r.repoId, label: r.repo })),
  ];
  return (
    <fieldset className="space-y-1.5" data-testid="team-policy-clash">
      <legend className="mb-1 text-body font-semibold text-ui-ink">Team rules</legend>
      <p className="text-meta text-ui-mute">The repository whose file sets this workspace’s settings, once you accept it.</p>
      {options.map((o) => (
        <label key={o.repoId ?? 'strictest'} className="flex items-center gap-2 text-body">
          <RadioInput
            name={`policy-clash-${workspaceId}`}
            checked={clash.repoId === o.repoId}
            disabled={save.isPending}
            onChange={() => save.mutate(o.repoId)}
          />
          {o.label}
        </label>
      ))}
      {!clash.usable && clash.repoId != null && (
        <p className="text-body text-ui-danger">
          {clash.repo ?? 'The chosen repository'} has no valid policy now, so nothing from it applies.
        </p>
      )}
      {save.isError && (
        <p role="alert" className="text-body text-ui-danger">
          Ensemble could not save the choice. Try again.
        </p>
      )}
    </fieldset>
  );
}

/**
 * THE TEAM RULES FILE, TO ACCEPT: every change it would make here, in words, and one Accept press for THIS
 * exact file (its hash). Accepted and unchanged: one line. Its related repositories, with an action for each
 * this workspace does not have.
 */
function TeamRulesPanel({ workspaceId, data }: { workspaceId: number; data: TeamPolicyResponse }): JSX.Element | null {
  const accept = useAcceptTeamPolicy(workspaceId);
  const t = data.teamRules;
  if (t == null || !data.applied) return null;
  return (
    <div className="space-y-2 rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-policy-accept">
      {t.accepted && t.changes.length === 0 ? (
        <p className="text-body text-ui-ink">You accepted {data.clash.repo}’s team rules. Your settings match them.</p>
      ) : t.changes.length === 0 ? (
        <p className="text-body text-ui-ink">{data.clash.repo}’s team rules match your settings.</p>
      ) : (
        <>
          <p className="text-body font-semibold text-ui-ink">
            {t.accepted ? `${data.clash.repo}’s team rules differ from your settings now:` : `Accepting ${data.clash.repo}’s team rules changes:`}
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-body text-ui-ink">
            {t.changes.map((c) => (
              <li key={c.key}>{c.words}</li>
            ))}
          </ul>
        </>
      )}
      {(!t.accepted || t.changes.length > 0) && t.fileHash != null && (
        <Button disabled={accept.isPending} onClick={() => accept.mutate({ repoId: t.repoId, fileHash: t.fileHash! })}>
          Accept
        </Button>
      )}
      {accept.isError && (
        <p role="alert" className="text-body text-ui-danger">
          The file changed, or Ensemble could not save. Read the changes above and try again.
        </p>
      )}
      {t.related.length > 0 && <RelatedRepos workspaceId={workspaceId} data={data} />}
    </div>
  );
}

function RelatedRepos({ workspaceId, data }: { workspaceId: number; data: TeamPolicyResponse }): JSX.Element {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const members = data.repos.map((r) => r.repoId);
  const add = async (repo: string): Promise<void> => {
    setBusy(repo);
    setFailed(false);
    try {
      const [owner, name] = repo.split('/') as [string, string];
      // A repo this copy does not sync is added (it lands in Default), then moved here; one in another
      // workspace is moved here.
      const all = await api.listRepos();
      const known = all.find((r) => `${r.owner}/${r.name}`.toLowerCase() === repo.toLowerCase());
      const id = known?.id ?? (await api.addRepo({ owner, name })).id;
      await api.setWorkspaceRepos(workspaceId, [...members, id]);
      await qc.invalidateQueries();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div data-testid="team-policy-related">
      <p className="text-body font-semibold text-ui-ink">Related repositories</p>
      <ul className="mt-1 space-y-1">
        {data.teamRules!.related.flatMap((g) =>
          g.related.map((r) => (
            <li key={`${g.repo}>${r.repo}`} className="flex flex-wrap items-center gap-2 text-body">
              <span>
                {g.repo} → {r.repo}
              </span>
              {r.state === 'in_workspace' ? (
                <span className="text-ui-mute">in this workspace</span>
              ) : (
                <Button disabled={busy != null} onClick={() => void add(r.repo)}>
                  {r.state === 'other_workspace' ? 'Move to this workspace' : 'Add to workspace'}
                </Button>
              )}
            </li>
          )),
        )}
      </ul>
      <p className="mt-1 text-meta text-ui-mute">A repository not in this workspace is still read from GitHub while a review runs.</p>
      {failed && (
        <p role="alert" className="text-body text-ui-danger">
          Ensemble could not add the repository. Try again.
        </p>
      )}
    </div>
  );
}

/** EXPORT AS TEAM CONFIG: a version-2 file built from this workspace's settings, fetched on the press. */
function ExportConfig({ workspaceId }: { workspaceId: number }): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = async (): Promise<void> => {
    setFailed(false);
    try {
      setText((await api.exportTeamPolicy(workspaceId)).json);
    } catch {
      setFailed(true);
    }
  };
  const download = (): void => {
    if (text == null) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'policy.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-2" data-testid="team-policy-export">
      <Button onClick={() => void load()}>Export as team config</Button>
      {failed && (
        <p role="alert" className="text-body text-ui-danger">
          Ensemble could not build the file. Try again.
        </p>
      )}
      {text != null && (
        <>
          <p className="text-meta text-ui-mute">
            Commit it as <code>{TEAM_POLICY_PATH}</code> in the repository you pick as the team rules.
          </p>
          <pre className="max-h-64 overflow-auto rounded-ui bg-ui-raise p-2 font-mono text-meta">{text}</pre>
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
        </>
      )}
    </div>
  );
}

export function TeamPolicySection(): JSX.Element {
  const { workspaceId } = useSettingsWorkspace();
  const q = useTeamPolicy(workspaceId);
  const licence = useLicenceStatus();
  const evaluate = useLicenceAction((_: void) => api.startLicenceEvaluation());
  const openSettings = useSettingsModal((s) => s.openSettings);

  if (workspaceId == null || q.data == null) return <ScopePendingSection title="Team policy" failed={q.isError} />;
  const data = q.data;
  const withFile = data.repos.filter((r) => r.state !== 'none');
  const without = data.repos.length - withFile.length;
  const canEvaluate = licence.data?.reminder.canEvaluate === true;

  return (
    <SectionShell
      title="Team policy"
      desc="Rules and settings your team commits to a repository, for every copy of Ensemble."
      info={<Info />}
    >
      {!data.applied && (
        <div className="rounded-ui p-2 ring-1 ring-inset ring-ui-line" data-testid="team-policy-not-applied">
          <p className="text-body text-ui-ink">This copy does not apply team policies: it needs a licence key.</p>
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
      {withFile.length === 0 ? (
        <p className="text-body text-ui-mute">No repository in this workspace has a policy file.</p>
      ) : (
        <ul className="space-y-2">
          {withFile.map((r) => (
            <RepoPolicy key={r.repoId} r={r} />
          ))}
        </ul>
      )}
      {withFile.some((r) => r.state === 'ok') && (
        <ClashChoice workspaceId={workspaceId} repos={withFile.filter((r) => r.state === 'ok')} clash={data.clash} />
      )}
      <TeamRulesPanel workspaceId={workspaceId} data={data} />
      {withFile.length > 0 && without > 0 && (
        <p className="text-meta text-ui-mute">
          {without === 1 ? '1 other repository has' : `${without} other repositories have`} no policy file.
        </p>
      )}
      <ExportConfig workspaceId={workspaceId} />
    </SectionShell>
  );
}

/**
 * One line under a workspace switch that a team policy may override: which repositories' policies
 * switch something off, while this copy applies them. Nothing when no policy applies.
 */
export function TeamPolicyNote({ workspaceId }: { workspaceId: number }): JSX.Element | null {
  const q = useTeamPolicy(workspaceId);
  const data = q.data;
  if (data == null || !data.applied) return null;
  // Only repos whose file switches something OFF (what applies to these switches at once).
  const repos = data.repos
    .filter((r) => r.state === 'ok' && r.policy != null && describeTeamPolicy(restrictiveTeamPolicy(r.policy)).length > 0)
    .map((r) => r.repo);
  if (repos.length === 0) return null;
  const openSettings = useSettingsModal.getState().openSettings;
  const named = repos.length <= 2 ? repos.join(' and ') : `${repos.slice(0, 2).join(', ')} and ${repos.length - 2} more`;
  return (
    <p className="text-meta text-ui-mute" data-testid="team-policy-note">
      The team policy in {named} switches some of these off for its pull requests.{' '}
      <button type="button" className="hit text-ui-ink underline" onClick={() => openSettings('team-policy')}>
        See Team policy
      </button>
      .
    </p>
  );
}
