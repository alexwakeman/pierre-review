import type { DocMeta } from '../../types';
import { DocLink, H2, Steps, Ui } from '../../kit';

export const meta: DocMeta = {
  title: 'Team config',
  summary: 'One file on GitHub that sets up a workspace, its repositories and its settings for everyone on a team.',
};

const EXAMPLE = `{
  "version": 2,
  "workspace": {
    "name": "Payments",
    "repos": ["acme/payments-api", "acme/payments-web", { "repo": "acme/shared-ui", "external": true }]
  },
  "auto_review": { "enabled": true, "diagrams": true },
  "auto_post": { "enabled": true, "auto_verdict": true },
  "review": { "effort": "high" },
  "dependencies": { "auto_merge": true, "trusted_bots": ["dependabot[bot]"] },
  "related_repos": { "acme/payments-web": ["acme/payments-api"] },
  "tracker": { "kind": "jira", "site": "https://acme.atlassian.net", "project_keys": ["PAY"] },
  "bots": [{ "login": "coderabbitai[bot]", "role": "review", "monthly_usd": 24 }],
  "note": "Agreed by the payments team."
}`;

export default function Page(): JSX.Element {
  return (
    <>
      <p>
        A team config is one JSON file on GitHub. It names a workspace, lists its repositories and sets its settings.
        Each person pastes the file&rsquo;s link into Ensemble. Ensemble creates the workspace, adds the repositories
        and applies the settings, so ten people no longer set up ten workspaces by hand. A change to the file is a pull
        request your team reviews like any other.
      </p>

      <H2 id="needs-a-licence-key">Needs a licence key</H2>
      <p>
        The team config is the one Ensemble feature that needs a licence key. A copy of Ensemble can load and check a
        team config while it holds a licence key or during its 30-day evaluation. If the key lapses, the settings it
        applied stay.
      </p>
      <p>
        Team size does not matter: a team of three or fewer can ask for a free key. See{' '}
        <DocLink to="licence/licence">the licence page</DocLink>.
      </p>

      <H2 id="load-a-config">Load a team config</H2>
      <Steps>
        <li>
          Put the file anywhere in a GitHub repository, for example:
          <pre>{EXAMPLE}</pre>
        </li>
        <li>
          Open <Ui>Settings → Team config</Ui>, paste the file&rsquo;s link and press <Ui>Preview</Ui>. Any GitHub
          link to the file works: a branch, a tag or a commit, and the raw link too. Ensemble reads it with your own{' '}
          <code>gh</code> login, so a private repository works when you can see it.
        </li>
        <li>
          The preview lists the workspace, the repositories it adds, and the settings in plain English. Nothing changes
          yet.
        </li>
        <li>
          Some repositories may already be in another workspace. Tick the ones to move here, or press{' '}
          <Ui>Move all</Ui>. A repository you do not tick stays where it is.
        </li>
        <li>
          Press <Ui>Apply</Ui>. Ensemble opens the workspace and loads its repositories.
        </li>
      </Steps>

      <H2 id="loading">While the repositories load</H2>
      <p>
        <Ui>Settings → Team config</Ui> shows each repository: waiting, adding, first sync, backfilling, ready, or
        paused for GitHub&rsquo;s rate limit. A repository you cannot see on GitHub shows <Ui>No access</Ui>; press{' '}
        <Ui>Retry</Ui> when you can. The toast at the bottom right counts the repositories that are ready.
      </p>

      <H2 id="what-apply-does">What Apply does</H2>
      <ul>
        <li>
          If you already have a workspace for the same link, or a workspace with the same name, Apply updates it. Otherwise
          Apply creates one.
        </li>
        <li>
          Apply only adds repositories. It never removes one. A repository the file does not list shows as{' '}
          <Ui>Not in the config</Ui>.
        </li>
        <li>
          The settings are starting settings. You can change any of them afterwards, and Ensemble does not change them
          back.
        </li>
      </ul>

      <H2 id="changes">When the file changes</H2>
      <p>
        Ensemble reads the file again when its repository syncs, else every 15 minutes, and when you press{' '}
        <Ui>Check now</Ui>. A link to a commit is one fixed version and is not checked again.
      </p>
      <ul>
        <li>A change that switches something off applies at once, and Settings lists it.</li>
        <li>
          Any other change waits. Settings lists it in plain English, and it applies when you press <Ui>Accept</Ui>.
        </li>
        <li>
          New repositories in the file are added when you accept. Repositories the file drops stay in your workspace.
        </li>
      </ul>
      <p>
        <Ui>Unlink</Ui> forgets the link. The workspace, its repositories and its settings stay.
      </p>

      <H2 id="what-it-holds">What a team config holds</H2>
      <p>Every key but <code>version</code> and <code>workspace</code> is optional. A key you leave out changes nothing.</p>
      <ul>
        <li>
          <code>workspace</code>: <code>name</code>, and <code>repos</code> as <code>&quot;owner/repo&quot;</code> or{' '}
          <code>{'{ "repo": "owner/repo", "external": true }'}</code> for an{' '}
          <DocLink to="getting-started/workspaces">External</DocLink> repository.
        </li>
        <li>
          <code>auto_review</code>: <code>enabled</code>, <code>auto_fix</code>, <code>diagrams</code>,{' '}
          <code>story_checks_all_repos</code>.
        </li>
        <li>
          <code>auto_post</code>: <code>enabled</code>, <code>scope</code>, <code>kinds</code>,{' '}
          <code>auto_verdict</code>, <code>resolve_own_threads</code>, <code>approve_impact</code>,{' '}
          <code>approve_leftovers</code>.
        </li>
        <li>
          <code>auto_fix</code>: <code>include</code> and <code>auto_push</code>.
        </li>
        <li>
          <code>review.effort</code>: <code>low</code>, <code>medium</code>, <code>high</code>, <code>xhigh</code> or{' '}
          <code>max</code>, for reviews of this workspace&rsquo;s pull requests.
        </li>
        <li>
          <code>dependencies</code>: the switches in <Ui>Settings → Dependencies</Ui>, plus{' '}
          <code>trusted_bots</code>.
        </li>
        <li>
          <code>tracker</code>: <code>kind</code> (<code>jira</code>, <code>github</code>, <code>linear</code> or{' '}
          <code>notion</code>), <code>site</code>, <code>project_keys</code>, <code>match_scope</code>. Each person
          connects their own account.
        </li>
        <li>
          <code>related_repos</code>: reviews of a repository also read the listed repositories.
        </li>
        <li>
          <code>reporting</code>: <code>working_hours</code>, <code>wait_budgets</code>, <code>sprint</code>,{' '}
          <code>comparison</code>, <code>hourly_cost_usd</code>, <code>chronology</code>.
        </li>
        <li>
          <code>sandbox.allowed_hosts</code> and <code>reference_docs</code> (<code>in_review</code>, <code>urls</code>).
        </li>
        <li>
          <code>bots</code>: per login, whether it is a bot, its role, its vendor, its label and its price.
        </li>
        <li>
          <code>note</code>: text shown in Settings, for the reason behind the settings.
        </li>
      </ul>
      <p>
        A team config never holds which AI runs (Claude or Codex) or its models, a sign-in, a token, your spending
        limit, or your My Turn mutes.
      </p>
      <p>
        A file with a mistake, such as a misspelt key, is not applied at all, and the preview lists each problem. A file
        with <code>&quot;version&quot;: 1</code> (the older <code>.ensemble/policy.json</code>) still loads from a
        link: it switches things off in the current workspace.
      </p>

      <H2 id="export">Start from your settings</H2>
      <Steps>
        <li>
          In <Ui>Settings → Team config</Ui>, press <Ui>Export this workspace</Ui>. Ensemble shows a team config built
          from the current workspace. You can <Ui>Copy</Ui> or <Ui>Download</Ui> it.
        </li>
        <li>
          To add it to a repository, pick one of the workspace&rsquo;s repositories and press{' '}
          <Ui>Raise a pull request</Ui>. Ensemble makes a new branch off the default branch, adds the file as{' '}
          <code>.ensemble/workspace.json</code> and opens a pull request with your GitHub login. You need permission to
          push to the repository.
        </li>
        <li>
          Review and merge the pull request as usual. Then share the link Ensemble shows, so each person can paste it in{' '}
          <Ui>Settings → Team config</Ui>.
        </li>
      </Steps>
      <p>
        If the repository already has the same file, Ensemble says so and opens nothing. Press the button again for the
        same file, and Ensemble shows the pull request that is already open.
      </p>
    </>
  );
}
