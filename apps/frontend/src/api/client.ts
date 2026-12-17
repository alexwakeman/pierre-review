import type { AskablePeopleResponse } from '@pierre-review/shared';
import type { RepoCodeFileResponse, RepoCodeTreeResponse } from '@pierre-review/shared';
import type { AdoptionCommentaryRequest, AdoptionCommentaryResponse, AiAdoptionReport } from '@pierre-review/shared';
import type {
  JiraAcFieldSettingsBody,
  JiraAcFieldSettingsResponse,
  JiraOpenPointsFieldBody,
  ReferenceDocMutationResponse,
  ReferenceDocSectionResponse,
  DocsSearchResponse,
  DocsSearchSort,
  ReferenceDocTreeResponse,
  ReferenceDocsChatBody,
  ReferenceDocsChatResponse,
  ReferenceDocsConversationResponse,
  ReferenceDocsConversationsResponse,
  ReferenceDocsResponse,
  ReferenceDocsSettings,
  RelatedReposResponse,
  SetRelatedReposBody,
  AddReferenceDocUrlBody,
  AddReferenceDocWikiBody,
  WikiCredentialsCheckResponse,
  WikiProviderId,
  WikiPreflightBody,
  WikiPreflightResponse,
  GithubDocsPreflightBody,
  GithubDocsPreflightResponse,
  AddReferenceDocGithubBody,
  RepoDocsCheckBody,
  RepoDocsCheckResponse,
  RepoDocsOffersAddResponse,
  RepoDocsOffersBody,
  RepoDocsOffersDismissResponse,
  WikiCredentialsSettings,
  WikiCredentialsUpdate,
  SetReferenceDocsSettingsBody,
  StartStoryDocsAlignmentBody,
  StartStoryDocsAlignmentResponse,
  StoryDocsAlignmentResponse,
  PrSequenceDiagramsResponse,
  RedrawSequenceDiagramResponse,
  RedrawStoryDiagramBody,
  TicketSequenceDiagramResponse,
  SonarConnectionCheck,
  SonarPostResponse,
  SonarPrResponse,
  WorkspaceSonarSettings,
  WorkspaceSonarUpdate,
  WorkspaceFigmaSettings,
  WorkspaceFigmaUpdate,
  FigmaConnectionCheck,
  ActiveReviewsResponse,
  DependencyMergeAllBody,
  DependencyMergeAllResponse,
  WorkspaceDependencyAutomationResponse,
  DependencyAutomationPatch,
  DependencyAutomationLogResponse,
  PushedSinceCommitsResponse,
  AddReviewCommentBody,
  AddReviewCommentResult,
  RequestReviewersBody,
  RequestReviewersResult,
  AiFixPickerPreview,
  AiFixPushBody,
  AiFixPushResult,
  AiFixResponse,
  AiFixStatusResponse,
  ApprovePrBody,
  ApprovePrResult,
  WithdrawApprovalResult,
  StartThreadCheckResponse,
  StartRepliesCheckResponse,
  ThreadCheckStatusResponse,
  RequestChangesBody,
  RequestChangesResult,
  CheckLogsResponse,
  CiRerunBody,
  CiRerunResult,
  GenerateFixBody,
  GenerateReviewBody,
  ReviewPostMode,
  ClaudeReview,
  ClaudeReviewListResponse,
  AiPickerModel,
  AiProviderId,
  ClaudeReviewResponse,
  ClaudeReviewStatesBody,
  ClaudeThreadJudgementsBody,
  ClaudeThreadJudgementsResponse,
  ClaudeReviewStatesResponse,
  ClearTeamClaimBody,
  ClearTeamClaimResponse,
  ClaudeReviewChatAnswer,
  ClaudeReviewChatBody,
  ClaudeReviewChatHistoryResponse,
  ClaudeReviewChatResponse,
  ClaudeReviewStatusResponse,
  ClaudeReviewVerdict,
  CreatePrCommentBody,
  CreatePrCommentResult,
  CreateRepoBody,
  ConflictCommitBody,
  ConflictFileContent,
  ConflictOpenBody,
  ConflictRegionEditBody,
  ConflictRegionEditResponse,
  ConflictSession,
  ConsolidatedFeedResponse,
  WorkspaceInsightsResponse,
  AttentionCardsResponse,
  AttentionLivenessBody,
  AiReviewsSeenBody,
  AiReviewsSeenResponse,
  AttentionLivenessResponse,
  DailyBriefResponse,
  FlowResponse,
  FlowTrendResponse,
  RepoWorkspaceMetricsResponse,
  WorkspaceMetricsDetailResponse,
  WorkspaceMetricsResponse,
  BotWindowKind,
  BotAnalyticsResponse,
  BotThemesResponse,
  BotBehaviourResponse,
  BotBenchmarkPlacementResponse,
  BotBenchmarkResponse,
  ResolvableThreadPrsResponse,
  BotFlaggingSelector,
  BotFlaggingRefine,
  BotFlaggingResponse,
  BotVolumeResponse,
  BotVolumeScatterResponse,
  BotDedupResponse,
  PrBotBehaviourResponse,
  DetectedReviewersResponse,
  WorkspaceReviewer,
  WorkspaceReviewerPatchBody,
  ReviewerCostBody,
  MeResponse,
  MlCategory,
  MlSeverity,
  SynthesisFlaggingSelect,
  SynthesisResponse,
  SynthesisScopeKind,
  VendorDisagreeDirection,
  MentionCandidate,
  MergersResponse,
  MergePrBody,
  MergePrResult,
  MergeQueueEnqueueBody,
  MergeQueueResult,
  ArmMergeBody,
  ArmedMergeRequest,
  ArmedMergeListResponse,
  BranchStatusResponse,
  BranchTrendsResponse,
  PrMlLabelsResponse,
  PrPushSummariesResponse,
  MlEnrichmentStatus,
  ClosePrResult,
  ReopenPrResult,
  PrMergeOptions,
  UpdateBranchBody,
  UpdateBranchResult,
  MyTurnDismissResponse,
  MyTurnDismissTarget,
  MyTurnResponse,
  ActivityResponse,
  InsightsResponse,
  BlastRadiusConfig,
  BlastRadiusConfigBody,
  BlastRadiusConfigResponse,
  LargePrThresholdBody,
  LargePrThresholdResponse,
  MyTurnSettings,
  MyTurnSettingsBody,
  FeatureSettings,
  FeatureSettingsBody,
  FeatureSettingsResponse,
  ToolId,
  ToolSwitchBody,
  ToolSwitchesResponse,
  RepoBotScoringBody,
  RepoOverviewResponse,
  MyTurnSettingsResponse,
  AiBudgetBody,
  AiBudgetResponse,
  CloneStorageResponse,
  AiProviderSetting,
  AiProviderSettingResponse,
  AiEffort,
  AiEffortSettingResponse,
  AiRunProfiles,
  AiRunProfilesResponse,
  AiApiKeySettingResponse,
  CodexLoginMethod,
  CodexLoginResponse,
  CodexLogoutResponse,
  AiRuntimeRemoveResponse,
  RepoAnalytics,
  RepoClaudeReviewsResponse,
  OpenPrsResponse,
  MergedPrsResponse,
  StoriesResponse,
  AiUsageReportResponse,
  StartStoryLabelRunBody,
  StoryLabelRunResponse,
  SprintGraphResponse,
  SprintGraphTokenResponse,
  SprintAskRequest,
  SprintAskResponse,
  SprintRefreshResponse,
  SprintStatusesUpdate,
  SprintStatusesResponse,
  TicketPrsResponse,
  TicketStoryResponse,
  TicketStatusChangeBody,
  TicketUpdateBody,
  TicketUpdateCurrent,
  TicketUpdateResponse,
  TicketStatusChangeResponse,
  TicketTransitionsResponse,
  TicketAssignBody,
  TicketAssignResponse,
  TicketAssignablesResponse,
  PostCommentResult,
  FollowUpReplyResult,
  PostReviewPreview,
  PostReviewResult,
  PrDetail,
  PrFilesResponse,
  PrFileContentResponse,
  PrFileFullDiffResponse,
  PrRefreshBody,
  PrRefreshResponse,
  SuggestedReviewersResponse,
  PrReviewWaitsResponse,
  ReviewerCandidateResponse,
  PeriodGrain,
  PeriodSeriesResponse,
  ProSettings,
  WorkspaceProSettings,
  WorkspaceProSettingsUpdate,
  WorkspaceTrackerSettings,
  WorkspaceTrackerUpdate,
  TrackerCopyBody,
  TrackerCopySourcesResponse,
  JiraFieldListResponse,
  LinearConnectionCheck,
  NotionSchemaResponse,
  TicketLinksBody,
  TicketLinksResponse,
  TicketMergedPrsResponse,
  JiraTicketDetails,
  JiraTicketRefreshBody,
  JiraAcFieldBody,
  WorkspaceSlackTargetResponse,
  WorkspaceSlackTargetUpdate,
  Repo,
  RepoSearchResponse,
  SuggestedReposResponse,
  SearchHitKind,
  SearchResponse,
  Workspace,
  WorkspaceRepoMode,
  WorkspacePendingMuteUpdate,
  FlowSettings,
  FlowActorView,
  ReleaseSettingsResponse,
  ReleaseOlderTagsBody,
  ReleaseOlderTagsResponse,
  ReleasesRefreshResponse,
  ReleasesResponse,
  ReleasePreviewBody,
  ReleasePreviewResponse,
  CreateReleaseBody,
  CreateReleaseResponse,
  ReleaseDetail,
  SetReleaseSettingsBody,
  SetReleaseReposBody,
  FlowPointersResponse,
  SandboxComposeFiles,
  SandboxFolderCheck,
  SandboxProjectSkills,
  SandboxRunningStatus,
  SandboxRuntimeStatus,
  SandboxStopAllResult,
  SandboxWorkspaceSettings,
  SandboxWorkspaceSettingsBody,
  WorkspacesResponse,
  ReactionLookupBody,
  ReactionLookupResponse,
  ReactionWriteBody,
  ReactionWriteResponse,
  ReplyResult,
  ReplyToThreadBody,
  ResolveThreadBody,
  ResolveThreadResult,
  ResolveBotThreadsBody,
  ResolveBotThreadsResult,
  ScopeResolveBotThreadsBody,
  SyncActivityResponse,
  SyncStatus,
  ThreadDetail,
  TimelineResponse,
  User,
  UserContributionStats,
  SetWorkspaceAutoReviewBody,
  WorkspaceAutoReviewResponse,
  AutoReviewSweepBody,
  AutoReviewSweepResponse,
  PostStoryGapsBody,
  PostStoryGapsResponse,
  PrTicketReviewsResponse,
  StartTicketReviewBody,
  StartTicketReviewResponse,
  TicketReview,
  CriterionConfirmationsResponse,
  ConfirmCriterionBody,
  TicketReviewStatesBody,
  PrRefQuery,
  ResolvePrRefsBody,
  ResolvePrRefsResponse,
  PrTabSummariesBody,
  PrTabSummariesResponse,
  TicketReviewStatesResponse,
  CiReview,
  CiReviewStatesBody,
  CiReviewStatesResponse,
  PrCiReviewResponse,
  StartCiReviewBody,
  StartCiReviewResponse,
  StoryBuild,
  StoryBuildDiffResponse,
  StoryBuildHotfixBasesResponse,
  StoryBuildPrDiffResponse,
  BuildPlanApproveBody,
  BuildPlanDecisionBody,
  BuildPlanReplyBody,
  BuildPlanRevisionResponse,
  BuildPlanView,
  StoryBuildDiscardResponse,
  StoryBuildClaimClearBody,
  StoryBuildClaimResponse,
  StoryBuildForTicketResponse,
  StoryBuildPushBody,
  StoryBuildAutoPushBody,
  AutoFixActiveResponse,
  AutoFixPanelResponse,
  StoryBuildActivityResponse,
  StoryBuildAutoApproveResponse,
  StoryBuildAutoPushResponse,
  StoryBuildTicketReviewResponse,
  StoryBuildHowToTestSeenResponse,
  StoryBuildScreensPostResponse,
  StoryBuildLoopContinueBody,
  StoryBuildLoopRouteResponse,
  StoryBuildLoopSettingsBody,
  StoryBuildPushResponse,
  StoryBuildStartResponse,
  SandboxSessionStartBody,
  SandboxSessionMessageBody,
  SandboxSessionBuildBody,
  SandboxSessionActionResponse,
  SandboxNetworkAllowBody,
  SandboxNetworkAllowResponse,
  SandboxSessionDiffResponse,
  ReviewSuggestionDismissResponse,
  StoryChatAskBody,
  StoryChatAskResponse,
  StoryChatDetailResponse,
  StoryChatListResponse,
  StoryChatLive,
  StoryChatPrepareBody,
  LicenceKeyProblem,
  LicenceKeyRequest,
  LicenceStatusResponse,
  TeamConfigAcceptBody,
  TeamConfigApplyBody,
  TeamConfigApplyResponse,
  TeamConfigExportPrBody,
  TeamConfigExportPrResponse,
  TeamConfigExportResponse,
  TeamConfigLoadingResponse,
  TeamConfigPreviewBody,
  TeamConfigPreviewResponse,
  TeamConfigResponse,
} from '@pierre-review/shared';
import { aiFixSessionPath, buildPlanPath, sandboxSessionPath, storyBuildPath } from '@pierre-review/shared';

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    // Seconds from a 429's Retry-After header (null when absent) — lets a poller honor
    // the server's own backoff instead of guessing (see usePrLiveRefresh).
    public retryAfterSeconds: number | null = null,
    // The body's machine-readable `error` (e.g. 'AutoReviewInProgress'), when it sent one.
    public code: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A team config file that is not valid: every problem, in words. */
export class TeamConfigFileError extends ApiError {
  constructor(
    status: number,
    message: string,
    public errors: string[],
  ) {
    super(status, message, null, 'InvalidConfig');
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let code: string | null = null;
    try {
      const body = (await res.json()) as { message?: string; error?: unknown };
      if (body.message) message = body.message;
      if (typeof body.error === 'string') code = body.error;
    } catch {
      /* non-JSON error body */
    }
    const ra = res.headers.get('retry-after');
    throw new ApiError(res.status, message, ra && /^\d+$/.test(ra) ? Number(ra) : null, code);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function get<T>(url: string, opts?: { signal?: AbortSignal }): Promise<T> {
  // `credentials: 'same-origin'`;
  // it's harmless (and a no-op) in local mode where there is no cookie.
  // `signal` (optional): a caller that can be cancelled (Reports → Download report) aborts the read.
  return fetch(url, { credentials: 'same-origin', signal: opts?.signal }).then((r) => handle<T>(r));
}

function jsonBody(method: string, body?: unknown): RequestInit {
  // Only declare a JSON content-type when we actually send a body. Fastify
  // rejects an empty body that claims `application/json` with a 400, which would
  // break bodyless calls (DELETE repo, POST sync, dismiss).
  // `credentials: 'same-origin'` carries the session cookie on write paths.
  if (body === undefined) return { method, credentials: 'same-origin' };
  return {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export { ApiError };

/** PUT /api/licence refused the key: why, in the server's words (docs/LICENSING.md). */
export class LicenceKeyRejected extends Error {
  constructor(public problem: LicenceKeyProblem) {
    super(`licence key rejected: ${problem}`);
    this.name = 'LicenceKeyRejected';
  }
}

// ── THE ONE SCOPE PARAMETER ──────────────────────────────────────────────────────────────────
// `workspace=<id>` (no leading `?`/`&`). A plain positive integer and nothing else: there is no
// sentinel vocabulary left ('all' / 'none' / 'teams' / 'teams:2,4' and the five client
// canonicalisers that produced them are all gone), so there is nothing to canonicalise and
// nothing to parse.
//
// ⚠ IT IS ALWAYS EMITTED, never diffed against a "default" value. The Default workspace's id
// varies per account, so there is no static default to diff against — omitting the parameter means
// "resolve me to whatever Default is", which is a different request, not a shorter spelling of the
// same one. Callers therefore take a REQUIRED `workspaceId: number`; the store holds
// `workspaceId: number | null` and nothing may render workspace-scoped data while it is null.
//
// The server resolves an absent / unparseable / unknown / another tenant's id to the caller's own
// Default workspace (never a 404 — every id yields the same response shape, so it is not an
// existence oracle) and echoes the resolved `workspaceId` back, so a stale stored id self-corrects.
function workspaceParam(workspaceId: number): string {
  return `workspace=${workspaceId}`;
}

/** Chronology's window on the wire: the workspace's reporting window, or a fixed number of days. */
function flowWindowParam(window: number | 'reporting'): string {
  return window === 'reporting' ? 'window=reporting' : `days=${window}`;
}

// `repoIds=<csv>` — a NARROWING WITHIN the workspace, never a scope in its own right. The server
// intersects it with the workspace's membership (`membership ∩ (repoIds ?? membership)`), so it
// can no longer reach outside the scope and can no longer disagree with it about the verdict:
// `?workspace=` owns "which workspace am I in", this only says "show me fewer of its repos".
//
// ⚠ IT IS EMITTED FOR AN EMPTY ARRAY TOO — `if (ids)`, never `if (ids && ids.length > 0)`. Under
// the old model an empty list was dropped and `null` on the wire meant "every repo in the ACCOUNT",
// so a scope that resolved to no repos was served the whole account: the precise opposite of what
// it asked for. `?workspace=` now closes that hole on its own (an empty workspace's membership is
// `[]` whatever this parameter says), but a builder that drops `[]` is the exact shape of that bug
// and must not be reintroduced — an empty selection is a real narrowing, not the absence of one.
//
// (For completeness: the server's parsers read a VALUE-less `repoIds=` as "no narrowing", the same
// as omitting it. That is not a contradiction — with `?workspace=` also on the wire both readings
// land on the same answer for the only case that can produce an empty array, an empty workspace.
// Do not lean on it: `repoIds=` is not a way to ask for nothing.)
function repoIdsParam(repoIds?: number[] | null): string {
  return repoIds ? `repoIds=${repoIds.join(',')}` : '';
}

// Join query fragments (already URL-encoded, no leading separators) onto a base path.
function withQuery(base: string, ...parts: (string | undefined)[]): string {
  const qs = parts.filter((p): p is string => Boolean(p)).join('&');
  return qs ? `${base}?${qs}` : base;
}

// The synthesis scope on the wire (plan P2.1). One builder for the GET and the POST so the two
// verbs can never address different cache rows; the server canonicalises (fills the 'findings'
// default, drops kind-irrelevant fields) so omitted-vs-explicit spellings land on one row too.
export interface SynthesisRequestParams {
  kind: SynthesisScopeKind;
  window: BotWindowKind;
  workspaceId: number;
  repoIds?: number[] | null;
  botUserId?: number | null;
  direction?: VendorDisagreeDirection | null;
  select?: SynthesisFlaggingSelect | null;
  severities?: MlSeverity[] | null;
  category?: MlCategory | null;
}

function synthesisQueryParts(p: SynthesisRequestParams): (string | undefined)[] {
  return [
    `kind=${encodeURIComponent(p.kind)}`,
    `window=${encodeURIComponent(p.window)}`,
    workspaceParam(p.workspaceId),
    repoIdsParam(p.repoIds),
    p.botUserId != null ? `botUserId=${p.botUserId}` : undefined,
    p.direction ? `direction=${encodeURIComponent(p.direction)}` : undefined,
    p.select ? `select=${encodeURIComponent(p.select)}` : undefined,
    p.severities && p.severities.length > 0
      ? `severities=${encodeURIComponent(p.severities.join(','))}`
      : undefined,
    p.category ? `category=${encodeURIComponent(p.category)}` : undefined,
  ];
}

export const api = {
  listRepos: () => get<Repo[]>('/api/repos'),
  searchRepos: (q: string, cursor?: string) =>
    get<RepoSearchResponse>(
      `/api/repos/search?q=${encodeURIComponent(q)}${
        cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      }`,
    ),
  // The viewer's recently-active repositories (first-run onboarding). Detected from GitHub
  // activity; already-added repos filtered out server-side; ordered most-recently-pushed first.
  suggestedRepos: () => get<SuggestedReposResponse>('/api/repos/suggested'),
  // Workspace-wide full-text search over the local index (PRs/reviews/comments/people).
  // `workspaceId` is the scope — the server turns it into repo ids itself, so a caller cannot widen
  // it and an empty workspace searches nothing rather than the whole account. `kinds` optionally
  // narrows to hit kinds; paginated.
  search: (opts: {
    q: string;
    workspaceId: number;
    kinds?: SearchHitKind[];
    limit?: number;
    offset?: number;
  }) => {
    const p = new URLSearchParams({ q: opts.q, workspace: String(opts.workspaceId) });
    if (opts.kinds && opts.kinds.length > 0) p.set('kinds', opts.kinds.join(','));
    if (opts.limit != null) p.set('limit', String(opts.limit));
    if (opts.offset != null) p.set('offset', String(opts.offset));
    return get<SearchResponse>(`/api/search?${p.toString()}`);
  },
  // Adding is the whole decision: the repo lands in a workspace and is immediately live
  // everywhere (Feed, Activity, My Turn, Bots). There is no follow-up per-repo visibility call —
  // `setRepoInboxWatch` and the `PATCH /api/repos/:id` body it wrote are both GONE.
  addRepo: (body: CreateRepoBody) =>
    fetch('/api/repos', jsonBody('POST', body)).then((r) => handle<Repo>(r)),
  deleteRepo: (id: number) =>
    fetch(`/api/repos/${id}`, jsonBody('DELETE')).then((r) => handle<void>(r)),
  syncRepo: (id: number, full = false) =>
    fetch(`/api/repos/${id}/sync${full ? '?full=true' : ''}`, jsonBody('POST')).then(
      (r) => handle<{ status: string }>(r),
    ),
  // Cancel an in-flight sync. Resolves once the backend has stopped the sync and
  // (for an initial-load repo) deleted it. `deleted` says whether it was removed.
  cancelSync: (id: number) =>
    fetch(`/api/repos/${id}/cancel`, jsonBody('POST')).then((r) =>
      handle<{ repoId: number; deleted: boolean }>(r),
    ),
  syncStatus: (id: number) => get<SyncStatus>(`/api/repos/${id}/sync-status`),
  // The account's HEAVY sync work only — full-mode walks (first-sync backfills, deep
  // re-syncs, queued-for-full). Routine incremental ticks are excluded SERVER-side, so
  // the global loading bar polling this never flickers on the 5-minute cron. Account-wide
  // grain (no workspace param), same reasoning as /api/ml-status.
  syncActivity: () => get<SyncActivityResponse>('/api/sync-activity'),

  // ---- Workspaces (CORE) ----
  //
  // A workspace groups an account's repos, and a repo belongs to EXACTLY ONE of them — a database
  // fact (`workspace_repos`, UNIQUE `(account_id, repo_id)`). Two consequences shape this block:
  //
  //   • ASSIGNMENT IS A MOVE, NOT AN ADD. Putting a repo in a workspace takes it out of whatever
  //     workspace it was in; there is no second membership row to create.
  //   • THERE IS NO UN-ASSIGN, and `unassignRepoFromTeam`'s route is GONE (not renamed). "Belongs
  //     to no workspace" is not a state, so removing a repo from a workspace IS moving it to the
  //     account's Default — expressed either by omitting it from a PATCH's `repoIds` (the server
  //     re-homes it) or by POSTing it to the Default workspace's own id.
  //
  // The listing repairs two silent invariants server-side before it answers: every account has a
  // Default row, and every repo has a membership row. So `listWorkspaces()` is also the client's
  // "make the world coherent" call, and the sync effect that resolves a null `workspaceId` reads
  // its `isDefault` row.
  listWorkspaces: () => get<WorkspacesResponse>('/api/workspaces'),
  // Always created with `isDefault: false` — the Default row is auto-created server-side and is the
  // only one that may carry the flag. A duplicate name 400s.
  createWorkspace: (name: string) =>
    fetch('/api/workspaces', jsonBody('POST', { name })).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Rename and/or SET the membership (PATCH accepts `{ name?, repoIds? }`). RENAMING THE DEFAULT IS
  // ALLOWED — it is not deletable, which is a different thing.
  renameWorkspace: (id: number, body: { name?: string; repoIds?: number[] }) =>
    fetch(`/api/workspaces/${id}`, jsonBody('PATCH', body)).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Replace a workspace's membership with exactly `repoIds`: ids ADDED are MOVED in, ids DROPPED
  // are re-homed to Default.
  //
  // ⚠ MEMBERSHIP IS THE ONLY THING THIS WRITES. A move never changes what a repo covers — every
  // repo is fully live in whichever workspace holds it (Feed, Activity, My Turn, Bots), so there
  // is no second per-repo visibility flag for a re-home to silently flip on or off. That used to
  // be a real hazard: the drop leg deliberately skipped the old `inboxWatch` write so a repo a
  // user had un-watched wasn't re-watched on its way out. The column is gone; the property now
  // holds by construction rather than by omission, and nothing here should start writing per-repo
  // state again.
  setWorkspaceRepos: (id: number, repoIds: number[]) =>
    fetch(`/api/workspaces/${id}`, jsonBody('PATCH', { repoIds })).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // 204 on success. ⚠ TWO OTHER OUTCOMES THE UI MUST TELL APART: 404 for a foreign/unknown id, and
  // **409 `{error:'DefaultWorkspace'}`** for the default row, which cannot be deleted — it is where
  // new repos land and where a deleted workspace's repos AND reviewer rows (judgements, vendor
  // names, prices) are re-homed. Hide the control on `workspace.isDefault` rather than relying on
  // the 409.
  deleteWorkspace: (id: number) =>
    fetch(`/api/workspaces/${id}`, jsonBody('DELETE')).then((r) => handle<void>(r)),
  // THE PENDING MUTE for one workspace — CORE and FREE on every tier, in both modes.
  //
  // ⚠ TWO INDEPENDENT FACTS, OR-ed, NEVER A CHAIN. `muted` silences the whole workspace;
  // `mutedRepoIds` is the EXACT muted set within that workspace's membership. Send either alone
  // or both; a key you omit is LEFT ALONE, which is what makes them independent rather than one
  // inheriting from the other. A repo is muted when either says so.
  //
  // ⚠ IT MUTES NOTHING ON SCREEN. A muted repo stays fully live everywhere — Feed, Timeline,
  // Activity, Bots, and the Pending board still lists its items in the broad "review or reply"
  // population. What stops is the OWNERSHIP CLAIM: the server downgrades those rows'
  // `relevance` to 'none', so the card reads "Review or reply" instead of "Your turn", the
  // browser notification stops firing and the "N need your attention" figures drop it.
  //
  // ⚠ `mutedRepoIds` MUST BE THE WHOLE SET FOR THIS WORKSPACE, not a delta: the server replaces
  // the muted set inside the named workspace's membership. Ids outside that membership are
  // ignored, and mutes in OTHER workspaces are untouched — a Save here can never reach them.
  setWorkspacePendingMute: (id: number, body: WorkspacePendingMuteUpdate) =>
    fetch(`/api/workspaces/${id}/pending-mute`, jsonBody('PUT', body)).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Auto Claude review for this workspace (CORE, local only — the route is not registered in the
  // cloud or under LIMN_AI_DISABLED). OFF until switched on; a 404 is "not this account's".
  // Settings → Dependencies: the three switches, the policy and the trusted bots (CORE). OFF by default.
  workspaceDependencyAutomation: (id: number) =>
    get<WorkspaceDependencyAutomationResponse>(`/api/workspaces/${id}/dependency-automation`),
  setWorkspaceDependencyAutomation: (id: number, patch: DependencyAutomationPatch) =>
    fetch(`/api/workspaces/${id}/dependency-automation`, jsonBody('PUT', patch)).then((r) =>
      handle<WorkspaceDependencyAutomationResponse>(r),
    ),
  // What the dependency automation did (Pending → Dependencies, fetched on a click). DB only.
  dependencyAutomationLog: (workspaceId: number) =>
    get<DependencyAutomationLogResponse>(`/api/dependencies/automation-log?workspace=${workspaceId}`),
  // Every commit a Pending "Pushed since" card counts (fetched only when the card is expanded). DB only.
  pushedSinceCommits: (workspaceId: number, prId: number) =>
    get<PushedSinceCommitsResponse>(`/api/my-turn/pushed-since/${prId}?workspace=${workspaceId}`),
  workspaceAutoReview: (id: number) =>
    get<WorkspaceAutoReviewResponse>(`/api/workspaces/${id}/auto-review`),
  setWorkspaceAutoReview: (id: number, body: SetWorkspaceAutoReviewBody) =>
    fetch(`/api/workspaces/${id}/auto-review`, jsonBody('PUT', body)).then((r) =>
      handle<WorkspaceAutoReviewResponse>(r),
    ),
  // "Run auto reviews now" (Open PRs) / "Retry" a failed auto run (`prId`, the AI Review tab): ONE
  // auto-review sweep of this workspace now. Always sends a JSON body (`{}` when none).
  runAutoReviewSweep: (id: number, body: AutoReviewSweepBody = {}) =>
    fetch(`/api/workspaces/${id}/auto-review/sweep`, jsonBody('POST', body)).then((r) =>
      handle<AutoReviewSweepResponse>(r),
    ),
  // Chronology's working hours and wait budgets for this workspace. ⚠ THE BODY IS THE WHOLE
  // OVERRIDE SET: a field left out goes back to its product default, and `{}` resets everything.
  setWorkspaceFlowSettings: (id: number, body: FlowSettings) =>
    fetch(`/api/workspaces/${id}/flow-settings`, jsonBody('PUT', body)).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Chronology's view for a workspace (`null` = back to the default, "People + bots"). Refetch
  // `flowFindings` + `flowTrend` (and the pointers) after it: every figure is re-measured.
  setWorkspaceFlowView: (id: number, view: FlowActorView | null) =>
    fetch(`/api/workspaces/${id}/flow-view`, jsonBody('PUT', { view })).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Settings → Releases (docs/RELEASES.md): the release + hotfix suffixes (null = not set; no default).
  // ⚠ The PUT body is the WHOLE setting; null or "" clears a suffix. Validate with the shared
  // `validateReleaseSettings` before sending — the 400 carries the same sentence.
  releaseSettings: (id: number) => get<ReleaseSettingsResponse>(`/api/workspaces/${id}/release-settings`),
  setReleaseSettings: (id: number, body: SetReleaseSettingsBody) =>
    fetch(`/api/workspaces/${id}/release-settings`, jsonBody('PUT', body)).then((r) =>
      handle<ReleaseSettingsResponse>(r),
    ),
  // Settings → Releases: the WHOLE set of repos ticked "Released from this workspace" (DB only).
  setReleaseRepos: (id: number, body: SetReleaseReposBody) =>
    fetch(`/api/workspaces/${id}/release-repos`, jsonBody('PUT', body)).then((r) => handle<ReleaseSettingsResponse>(r)),
  // This Sprint → Releases: the release check over stored tags, ranges and tickets, with each repo's
  // scan progress (DB + memory only; the tab polls it while a repo is checking).
  releases: (workspaceId: number) => get<ReleasesResponse>(withQuery('/api/releases', workspaceParam(workspaceId))),
  // Refresh (a reader's press): the held tickets read again from the tracker, then the check.
  refreshReleases: (workspaceId: number) =>
    fetch(withQuery('/api/releases/refresh', workspaceParam(workspaceId)), { method: 'POST' }).then((r) =>
      handle<ReleasesRefreshResponse>(r),
    ),
  // "Show 50 more" (a reader's press): one repo's older band lists up to `wanted` tags; the scan reads
  // on in the background (the tab's poll shows its progress).
  releaseOlderTags: (workspaceId: number, body: ReleaseOlderTagsBody) =>
    fetch(withQuery('/api/releases/older-tags', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<ReleaseOlderTagsResponse>(r),
    ),
  // "Create release…": the dialog's preview (notes + comment), Confirm (the writes), one stored release.
  releasePreview: (workspaceId: number, body: ReleasePreviewBody) =>
    fetch(withQuery('/api/releases/preview', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<ReleasePreviewResponse>(r),
    ),
  createRelease: (workspaceId: number, body: CreateReleaseBody) =>
    fetch(withQuery('/api/releases', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<CreateReleaseResponse>(r),
    ),
  release: (id: number) => get<ReleaseDetail>(`/api/releases/${id}`),
  // Settings → Workspace → Sandbox (docs/SANDBOX.md § The workspace mirror). Registered only while AI
  // is on. ⚠ The PUT body is the WHOLE setting: a field left out goes back to its default.
  sandboxSettings: (id: number) =>
    fetch(`/api/workspaces/${id}/sandbox`).then((r) => handle<SandboxWorkspaceSettings>(r)),
  setSandboxSettings: (id: number, body: SandboxWorkspaceSettingsBody) =>
    fetch(`/api/workspaces/${id}/sandbox`, jsonBody('PUT', body)).then((r) => handle<SandboxWorkspaceSettings>(r)),
  // The clone / memory check: finds the reader's clones through their Claude projects (disk walks).
  checkSandboxFolder: (id: number) =>
    fetch(`/api/workspaces/${id}/sandbox/check`, jsonBody('POST', {})).then((r) => handle<SandboxFolderCheck>(r)),
  // The compose files of each workspace repository, from Limn's own clone cache (no network).
  sandboxComposeFiles: (id: number) => get<SandboxComposeFiles>(`/api/workspaces/${id}/sandbox/compose-files`),
  // The skills each workspace repository keeps in its own tree, from Limn's own clone cache (no network).
  sandboxProjectSkills: (id: number) => get<SandboxProjectSkills>(`/api/workspaces/${id}/sandbox/project-skills`),
  addSandboxAllowedHost: (id: number, rule: string) =>
    fetch(`/api/workspaces/${id}/sandbox/allowed-hosts`, jsonBody('POST', { rule })).then((r) => handle<SandboxWorkspaceSettings>(r)),
  removeSandboxAllowedHost: (id: number, rule: string) =>
    fetch(`/api/workspaces/${id}/sandbox/allowed-hosts`, jsonBody('DELETE', { rule })).then((r) => handle<SandboxWorkspaceSettings>(r)),
  // The container runtime on THIS computer (not workspace-scoped; cached 10 s server-side): the build
  // tab's start state and Settings → Sandbox's status line.
  sandboxRuntime: () => get<SandboxRuntimeStatus>('/api/sandbox/runtime'),
  // This Limn's sandboxes running now (read from the runtime; Settings → Sandbox, never polled) and
  // "Stop all" (every session closed, every leftover removed).
  sandboxRunning: () => get<SandboxRunningStatus>('/api/sandbox/running'),
  stopAllSandboxes: () => fetch('/api/sandbox/stop-all', jsonBody('POST', {})).then((r) => handle<SandboxStopAllResult>(r)),
  // MOVE one repo into this workspace. Membership is the only write (see `setWorkspaceRepos`) —
  // the repo was already fully live wherever it was, and it stays fully live here.
  // To take a repo OUT of a workspace, move it into the Default one — there is no delete route.
  // EXTERNAL REPOS: how the workspace treats one member — 'watched' (the default) or 'external'
  // (cloned for Implement and AI Fix, linked to tickets; only its project PRs on Open PRs and
  // Pending; never in Reports; no automatic action). DB only. 404 when the repo is not a member.
  setWorkspaceRepoMode: (workspaceId: number, repoId: number, mode: WorkspaceRepoMode) =>
    fetch(`/api/workspaces/${workspaceId}/repos/${repoId}/mode`, jsonBody('PUT', { mode })).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  // Take one repo out of one workspace, keeping its other memberships. 409 `LastMembership` when it
  // is the repo's only workspace (remove it from Limn with `deleteRepo` instead).
  removeRepoFromWorkspace: (workspaceId: number, repoId: number) =>
    fetch(`/api/workspaces/${workspaceId}/repos/${repoId}`, jsonBody('DELETE')).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),
  assignRepoToWorkspace: (workspaceId: number, repoId: number) =>
    fetch(`/api/workspaces/${workspaceId}/repos`, jsonBody('POST', { repoId })).then((r) =>
      handle<{ workspace: Workspace }>(r),
    ),

  listUsers: () => get<User[]>('/api/users'),
  // One contributor's ALL-TIME totals (PRs authored by state, reviews given, comments) for the
  // user popover. Counts only: the caller already has the account-scoped user roster from
  // `listUsers`.
  //
  // ⚠ `workspaceId` IS REQUIRED AND IS NOT COSMETIC. The server narrows to
  // `membership ∩ (repoIds ?? membership)`, so a `repoIds` from OUTSIDE the named workspace
  // intersects to nothing and the popover reports all zeros. When the handle was clicked inside a
  // PR, pass that PR's repo AND that repo's OWN workspace (`Repo.workspaceId`) — a PR can be opened
  // from another workspace via `?pr=`, a restored tab or a search hit, and the currently-SELECTED
  // workspace would then be the wrong one. Otherwise pass the active workspace and the
  // FilterBar-visible repo set, which is what the popover's caption says it is showing.
  userStats: (userId: number, workspaceId: number, repoIds?: number[] | null) =>
    get<UserContributionStats>(
      withQuery(
        `/api/users/${userId}/stats`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
      ),
    ),
  mergers: () => get<MergersResponse>('/api/mergers'),
  // `setUserBot` was removed with `PATCH /api/users/:id`: it wrote the GLOBAL users row with
  // no ownership check, so one tenant could permanently reclassify a login for everyone. It
  // had no caller. Bot classification is `setWorkspaceReviewer` below, which writes the
  // account-scoped, per-WORKSPACE `workspace_reviewers` table.

  // ── THE FOUR SEARCH-STRING CONTENT READS ────────────────────────────────────────────────────
  // `timeline` / `openPrs` / `inbox` / `consolidatedFeed` take a pre-built query string rather than
  // named arguments, because their filter surface is wide and lives in the store.
  //
  // ⚠ THE BUILDER MUST PUT `workspace=<id>` IN THAT STRING, and must emit `repoIds` even when the
  // list is EMPTY. These routes used to carry repo ids alone, with `null` meaning "every repo of
  // the account" — which under a workspace scope is two bugs at once: an empty workspace sends no
  // ids and is served the WHOLE ACCOUNT, and two different workspaces both sitting on
  // `repoIds = null` produce the SAME query string, so React Query serves one workspace's data
  // under the other's cache key with no refetch. The cache key must carry `ws:<id>` too — the
  // request being right does not make the key right. The five workspace-scoped content routes are
  // `/api/activity`, `/api/activity/feed`, `/api/timeline`, `/api/open-prs` and
  // `/api/branch-status`; their builders are `buildTimelineSearch` / `buildOpenPrsSearch` in
  // `store/filters.ts`, `activitySearch` in `hooks/useActivity.ts`, and `hooks/
  // {useConsolidatedFeed,useBranchStatus}.ts`.
  timeline: (search: string) =>
    get<TimelineResponse>(`/api/timeline${search ? `?${search}` : ''}`),
  openPrs: (search: string) =>
    get<OpenPrsResponse>(`/api/open-prs${search ? `?${search}` : ''}`),
  // NOT workspace-scoped, deliberately: `/api/insights` is a per-repo snapshot whose caller already
  // names its repos, so there is no scope left for a workspace to decide. `repoIds` only.
  insights: (search: string) =>
    get<InsightsResponse>(`/api/insights${search ? `?${search}` : ''}`),
  repoAnalytics: (repoId: number) =>
    get<RepoAnalytics>(`/api/insights/${repoId}/analytics`),
  pr: (id: number) => get<PrDetail>(`/api/prs/${id}`),
  // Live PR-detail freshness (probe-gated server-side; a quiet poll tick is free). The
  // manual Refresh button passes {wait:true} — an unconditional re-read of GitHub that
  // queues behind any in-flight sync. `{synced:false}` is a report, not an error.
  refreshPr: (id: number, opts?: PrRefreshBody) =>
    fetch(`/api/prs/${id}/refresh`, jsonBody('POST', opts?.wait ? { wait: true } : {})).then(
      (r) => handle<PrRefreshResponse>(r),
    ),
  // Suggested reviewers — a live query (deliberately NOT part of the cached PR detail) so it
  // reflects current state (empties the moment a reviewer is requested).
  suggestedReviewers: (id: number) =>
    get<SuggestedReviewersResponse>(`/api/prs/${id}/suggested-reviewers`),
  // How long each outstanding review request has waited, against the review target (DB only).
  prReviewWaits: (id: number) => get<PrReviewWaitsResponse>(`/api/prs/${id}/review-waits`),
  // "Ask someone else" — the one person to ask. CLICK-gated (it reads CODEOWNERS).
  reviewerCandidate: (id: number) =>
    get<ReviewerCandidateResponse>(`/api/prs/${id}/reviewer-candidate`),
  // "Someone else": the workspace people to ask for a review, mergers first (DB only; fetched when
  // the reader opens the picker).
  askablePeople: (prId: number, workspaceId: number) =>
    get<AskablePeopleResponse>(`/api/prs/${prId}/askable-people?${workspaceParam(workspaceId)}`),
  thread: (id: number) => get<ThreadDetail>(`/api/threads/${id}`),
  // @mention candidates for a PR, pre-ranked by proximity (self + bots excluded), each
  // flagged `isMaintainer` for this PR's repo.
  mentionCandidates: (prId: number) =>
    get<MentionCandidate[]>(`/api/prs/${prId}/mention-candidates`),
  prFiles: (id: number) => get<PrFilesResponse>(`/api/prs/${id}/files`),
  // "Load next 100 files" — one later page of the same listing (page 2 onward; click-gated).
  prFilesPage: (id: number, page: number) =>
    get<PrFilesResponse>(`/api/prs/${id}/files?page=${page}`),
  // A gap marker's "Show N hidden lines": one file's raw lines at the PR head or merge base.
  prFileContent: (id: number, path: string, side: 'head' | 'base') =>
    get<PrFileContentResponse>(
      `/api/prs/${id}/files/content?path=${encodeURIComponent(path)}&side=${side}`,
    ),
  // "Load full diff" for a file GitHub sent no patch for — diffed server-side.
  prFileFullDiff: (id: number, path: string, previousPath: string | null) =>
    get<PrFileFullDiffResponse>(
      `/api/prs/${id}/files/diff?path=${encodeURIComponent(path)}${
        previousPath ? `&previousPath=${encodeURIComponent(previousPath)}` : ''
      }`,
    ),
  // A WINDOW of a failed GitHub Actions check's logs (fetched live, never stored).
  //
  // Two shapes, mirroring the route: pass `tail` for the legacy "last N lines" open, or an
  // explicit `startByte`/`endByte` range for the scroll-up "load earlier" step (feed back the
  // `startByte` the previous response reported, minus the chunk you want). The response always
  // states the window it actually served plus `hasMore` (more log exists ABOVE it).
  checkLogs: (
    prId: number,
    jobId: number,
    opts?: { tail?: number; startByte?: number; endByte?: number },
  ) => {
    const p = new URLSearchParams();
    if (opts?.tail != null) p.set('tail', String(opts.tail));
    if (opts?.startByte != null) p.set('startByte', String(opts.startByte));
    if (opts?.endByte != null) p.set('endByte', String(opts.endByte));
    const qs = p.toString();
    return get<CheckLogsResponse>(
      `/api/prs/${prId}/checks/${jobId}/logs${qs ? `?${qs}` : ''}`,
    );
  },
  // Re-trigger a GitHub Actions workflow run (needs repo write access).
  rerunCi: (prId: number, body: CiRerunBody) =>
    fetch(`/api/prs/${prId}/ci/rerun`, jsonBody('POST', body)).then((r) =>
      handle<CiRerunResult>(r),
    ),

  // ---- PR write actions ----
  replyToThread: (threadId: number, body: ReplyToThreadBody) =>
    fetch(`/api/threads/${threadId}/reply`, jsonBody('POST', body)).then((r) =>
      handle<ReplyResult>(r),
    ),
  resolveThread: (threadId: number, body: ResolveThreadBody) =>
    fetch(`/api/threads/${threadId}/resolve`, jsonBody('POST', body)).then((r) =>
      handle<ResolveThreadResult>(r),
    ),
  // Bulk-resolve the likely-addressed review-bot threads on a PR (Phase 3 "clear the bot
  // backlog"). The server re-derives eligibility; we send the reviewed thread-id list.
  resolveBotThreads: (prId: number, body: ResolveBotThreadsBody) =>
    fetch(`/api/prs/${prId}/resolve-bot-threads`, jsonBody('POST', body)).then((r) =>
      handle<ResolveBotThreadsResult>(r),
    ),
  createPrComment: (prId: number, body: CreatePrCommentBody) =>
    fetch(`/api/prs/${prId}/comment`, jsonBody('POST', body)).then((r) =>
      handle<CreatePrCommentResult>(r),
    ),
  approvePr: (prId: number, body?: ApprovePrBody) =>
    fetch(`/api/prs/${prId}/approve`, jsonBody('POST', body ?? {})).then((r) =>
      handle<ApprovePrResult>(r),
    ),
  // Withdraw the viewer's own approval: GitHub dismisses that APPROVED review with the shared
  // WITHDRAW_APPROVAL_MESSAGE. A refusal is a 4xx whose `message` is shown as written.
  withdrawApproval: (prId: number) =>
    fetch(`/api/prs/${prId}/withdraw-approval`, jsonBody('POST', {})).then((r) =>
      handle<WithdrawApprovalResult>(r),
    ),
  // Request changes. A blank or absent body is sent by the server as "Changes requested."
  // (GitHub refuses a request-changes review with no text).
  requestChanges: (prId: number, body?: RequestChangesBody) =>
    fetch(`/api/prs/${prId}/request-changes`, jsonBody('POST', body ?? {})).then((r) =>
      handle<RequestChangesResult>(r),
    ),
  // Merge control (CORE / free tier): the repo's allowed methods + live mergeability, the
  // merge itself, and the update-branch-from-trunk.
  mergeOptions: (prId: number) => get<PrMergeOptions>(`/api/prs/${prId}/merge-options`),
  mergePr: (prId: number, body: MergePrBody) =>
    fetch(`/api/prs/${prId}/merge`, jsonBody('POST', body)).then((r) => handle<MergePrResult>(r)),
  // Close a PR without merging (CORE / free tier). Reversible on GitHub.
  closePr: (prId: number) =>
    fetch(`/api/prs/${prId}/close`, jsonBody('POST', {})).then((r) => handle<ClosePrResult>(r)),
  // Reopen a closed, unmerged PR (CORE / free tier). 409 when GitHub refuses — usually the head
  // branch is gone; `handle` surfaces the server's message on the ApiError.
  reopenPr: (prId: number) =>
    fetch(`/api/prs/${prId}/reopen`, jsonBody('POST', {})).then((r) => handle<ReopenPrResult>(r)),
  updatePrBranch: (prId: number, body?: UpdateBranchBody) =>
    fetch(`/api/prs/${prId}/update-branch`, jsonBody('POST', body ?? {})).then((r) =>
      handle<UpdateBranchResult>(r),
    ),

  // ---- The merge-conflict resolver (CORE / free, BOTH MODES) ----
  //
  // ⚠ THESE ROUTES EXIST IN BOTH MODES. `app.ts` registers the family unconditionally and
  // `MeResponse.conflictResolver` is `true` in both — the old "local only" gate is RETRACTED
  // (docs/MERGE-CI-TRUNK.md § Resolving conflicts in the app). That field stays on the wire as
  // the ONE thing deciding whether a caller may reach for these, and it gates every entry
  // button; nothing here probes.
  //
  // ⚠ EXACTLY ONE OF THESE SENDS FILE CONTENT, AND IT IS NOT THE COMMIT. `editConflictRegion`
  // carries the lines a reader typed for ONE region, which the server validates before it mints
  // a handle for them. Every field of every other request, the commit included, is an index, an
  // id or an enum member: an accepted model suggestion travels back as an opaque `suggestionId`
  // and a hand-edited region as an opaque `editId`, both addressing text the SERVER holds.
  //
  // Open and commit are ASYNCHRONOUS: both validate everything cheap synchronously and refuse
  // with a real status code, then answer 202 and run. Progress arrives on the ONE session SSE
  // stream (`hooks/useConflictSession.ts` via `sseStream`) — a cold clone on a large repository
  // blows past Fastify's 60s request timeout, so neither may be a long-held request.
  openConflictSession: (prId: number, body?: ConflictOpenBody) =>
    fetch(`/api/prs/${prId}/conflicts`, jsonBody('POST', body ?? {})).then((r) =>
      handle<ConflictSession>(r),
    ),
  // The manifest — files, counts, pins, landing strategies. A Map lookup on the server; the
  // regions are NOT in it (a 30-file conflict carrying them inline is a multi-megabyte payload).
  conflictSession: (prId: number, sessionId: string) =>
    get<ConflictSession>(
      `/api/prs/${prId}/conflicts?session=${encodeURIComponent(sessionId)}`,
    ),
  // ONE file's regions, fetched on selection. Files are addressed by INDEX — a path never travels
  // in a URL.
  conflictFile: (prId: number, sessionId: string, fileIndex: number) =>
    get<ConflictFileContent>(
      `/api/prs/${prId}/conflicts/files/${fileIndex}?session=${encodeURIComponent(sessionId)}`,
    ),
  // ONE region's result, typed by the reader → an opaque `editId` the commit body carries. The
  // server validates the text (no NUL, no lone surrogate, no BOM, no surviving conflict marker,
  // a size cap) BEFORE the id exists, so a handle that came back is a handle whose bytes were
  // checked. ⚠ A REFUSAL IS A 200 CARRYING `{ok:false}` and the server's own sentence — an
  // outcome the reader fixes, not a transport error. A DEAD SESSION is still a 409, the same as
  // on every other route here, and `handle` throws it with the server's message.
  editConflictRegion: (prId: number, body: ConflictRegionEditBody) =>
    fetch(`/api/prs/${prId}/conflicts/edit`, jsonBody('POST', body)).then((r) =>
      handle<ConflictRegionEditResponse>(r),
    ),
  // The push. The body echoes the pins (`expectedHeadSha`, `expectedBaseSha`, `modelHash`); a
  // mismatch is refused and nothing is written.
  commitConflictResolution: (prId: number, body: ConflictCommitBody) =>
    fetch(`/api/prs/${prId}/conflicts/commit`, jsonBody('POST', body)).then((r) =>
      handle<ConflictSession>(r),
    ),
  // Drop the server's session. Nothing is stored, so this frees memory and releases the PR's job
  // slot — there is no worktree to prune and no row to delete.
  closeConflictSession: (prId: number, sessionId: string) =>
    fetch(
      `/api/prs/${prId}/conflicts?session=${encodeURIComponent(sessionId)}`,
      jsonBody('DELETE'),
    ).then((r) => handle<void>(r)),

  // ---- Merge queue (GitHub-native) ----
  // Enqueue / dequeue this PR on the repo's merge queue. Only offerable when
  // `mergeOptions().mergeQueue?.enabled` — the routes 400 otherwise rather than guessing.
  enqueueMergeQueue: (prId: number, body?: MergeQueueEnqueueBody) =>
    fetch(`/api/prs/${prId}/merge-queue`, jsonBody('POST', body ?? {})).then((r) =>
      handle<MergeQueueResult>(r),
    ),
  dequeueMergeQueue: (prId: number) =>
    fetch(`/api/prs/${prId}/merge-queue`, jsonBody('DELETE')).then((r) =>
      handle<MergeQueueResult>(r),
    ),

  // ---- Auto-merge (Pierre-side "arm it and walk away") ----
  // Arm: record the intent to merge THIS head once the blockers clear. The server pins the
  // current head SHA as `expectedHeadOid`, so a later push disarms instead of merging code the
  // user never saw. Disarm resolves to void (204).
  armAutoMerge: (prId: number, body: ArmMergeBody) =>
    fetch(`/api/prs/${prId}/auto-merge`, jsonBody('POST', body)).then((r) =>
      handle<ArmedMergeRequest>(r),
    ),
  disarmAutoMerge: (prId: number) =>
    fetch(`/api/prs/${prId}/auto-merge`, jsonBody('DELETE')).then((r) => handle<void>(r)),
  // Pending → Dependencies' "Merge or arm all": the tab's listed PR ids, processed one by one
  // server-side. `dryRun` plans from synced rows (no GitHub) for the confirm dialog.
  mergeAllDependencies: (workspaceId: number, body: DependencyMergeAllBody) =>
    fetch(
      `/api/dependencies/merge-all?workspace=${workspaceId}`,
      jsonBody('POST', body),
    ).then((r) => handle<DependencyMergeAllResponse>(r)),
  // Every armed (and recently-resolved) intent for the account — the cross-PR "what's queued
  // to land" surface. Pure DB read.
  armedMerges: () => get<ArmedMergeListResponse>('/api/auto-merge'),

  // ---- Default-branch status ("is trunk green?") ----
  // Per-repo default-branch head + recent trunk commits with their CI state, for the active
  // WORKSPACE. Pure DB read off the branch sync — never a live GitHub call.
  //
  // ⚠ THE FIFTH AND LAST OF THE WORKSPACE-SCOPED CONTENT ROUTES, and a `search` passthrough like
  // the other four: the same two rules apply, and `branchStatusSearch` in `hooks/useBranchStatus.ts`
  // owns the builder. `workspace=<id>` must be in the string (without it an EMPTY workspace sends no
  // ids and is served the whole account's trunk strip, and two workspaces on `repoIds = null`
  // collide in one cache slot), and `repoIds` must be emitted even when empty.
  branchStatus: (search: string) =>
    get<BranchStatusResponse>(`/api/branch-status${search ? `?${search}` : ''}`),
  // The two lazy trend series behind an EXPANDED default-branch row (CI failures/day over the
  // retained trunk window, LOC merged/week). One repo, fetched only on expand — deliberately not
  // part of the workspace-scoped branchStatus payload above. Pure DB read; ownership → 404.
  branchTrends: (repoId: number) =>
    get<BranchTrendsResponse>(`/api/branch-trends?repoId=${repoId}`),
  addReviewComment: (prId: number, body: AddReviewCommentBody) =>
    fetch(`/api/prs/${prId}/review-comment`, jsonBody('POST', body)).then((r) =>
      handle<AddReviewCommentResult>(r),
    ),
  requestReviewers: (prId: number, body: RequestReviewersBody) =>
    fetch(`/api/prs/${prId}/request-reviewers`, jsonBody('POST', body)).then((r) =>
      handle<RequestReviewersResult>(r),
    ),

  // ---- Activity (Workstream 1; CORE, no AI) ----
  // The multi-repo triage aggregate (per repo: stats, thread totals, grouped PRs) for the
  // active WORKSPACE. A pure DB read — "Refresh" re-queries this, it never triggers a GitHub sync.
  //
  // ⚠ Its `search` string MUST carry `workspace=<id>` (and `repoIds` even when empty) — see the
  // note above `timeline`. `activitySearch` in `hooks/useActivity.ts` owns this builder.
  inbox: (search: string) =>
    get<ActivityResponse>(`/api/activity${search ? `?${search}` : ''}`),
  // The consolidated Feed (the Activity "Feed" entry): one chronological stream across the
  // workspace's repos, each row flagged `isMyTurn` by participation. Pure DB read. The
  // `search` string carries the workspace + the active repo/member narrowing (`workspace`,
  // `repoIds`, `userIds`, …) — the bots-only path in particular NEEDS the workspace id, since "is
  // this login a bot" is a workspace fact. `hooks/useConsolidatedFeed.ts` owns this builder.
  consolidatedFeed: (search: string) =>
    get<ConsolidatedFeedResponse>(`/api/activity/feed${search ? `?${search}` : ''}`),
  // Mark the Activity Feed as seen (server-side "seen" marker → resets the new-My-Turn count).
  markFeedSeen: () =>
    fetch('/api/activity/feed/mark-seen', jsonBody('POST')).then((r) =>
      handle<{ feedLastSeenAt: string }>(r),
    ),
  // The account's large-PR threshold, in lines of CODE churn. ACCOUNT-GRAINED — there is no
  // `?workspace=`, and the backend strips an unknown key rather than rejecting it, so a caller
  // that "scoped" this would get a silent account-wide write. `null` RESETS to the product
  // default (a column write, never a row delete); the response echoes the same two fields
  // /api/me carries, so the Settings section renders the result without waiting for a refetch.
  setLargePrThreshold: (threshold: number | null) =>
    fetch('/api/me/large-pr-threshold', jsonBody('POST', { threshold } as LargePrThresholdBody)).then(
      (r) => handle<LargePrThresholdResponse>(r),
    ),
  // The BLAST-RADIUS reading settings. ACCOUNT-GRAINED like the threshold above and unscoped for
  // the same reason. A PUT because the body is the WHOLE settings object — it replaces the stored
  // blob rather than merging into it. `null` RESETS to the product defaults.
  // ⚠ The response echoes WHAT WAS STORED, not what was sent: the server drops unknown surfaces
  // and out-of-range overrides, so rendering the request body would show a choice the database
  // does not hold.
  setBlastRadiusConfig: (config: BlastRadiusConfig | null) =>
    fetch(
      '/api/me/blast-radius-config',
      jsonBody('PUT', { config } as BlastRadiusConfigBody),
    ).then((r) => handle<BlastRadiusConfigResponse>(r)),
  // The reader's MY TURN settings (Settings → Pending): the one survey switch. ACCOUNT-GRAINED and
  // unscoped like the two above. Echoes what was stored.
  setMyTurnSettings: (settings: MyTurnSettings) =>
    fetch(
      '/api/me/my-turn-settings',
      jsonBody('PUT', { settings } as MyTurnSettingsBody),
    ).then((r) => handle<MyTurnSettingsResponse>(r)),
  // SETTINGS → FEATURES: which sidebar destinations show. ACCOUNT-GRAINED, a PUT of the WHOLE
  // switches object (overrides only; `null` resets every switch). Echoes what was stored and the
  // resolved `features`, which the SPA seats on `['me']` at once.
  // SETTINGS → FEATURES, THE TOOL SWITCHES (shared tool-switches.ts): ONE switch, null = its default.
  setToolSwitch: (id: ToolId, on: boolean | null) =>
    fetch('/api/me/tool-switches', jsonBody('PUT', { id, on } as ToolSwitchBody)).then((r) =>
      handle<ToolSwitchesResponse>(r),
    ),
  // Score a repo's bot comments (opt-in), or stop (Repos & workspaces → the repo's panel). Echoes the repo.
  setRepoBotScoring: (repoId: number, enabled: boolean) =>
    fetch(`/api/repos/${repoId}/bot-scoring`, jsonBody('PUT', { enabled } as RepoBotScoringBody)).then((r) =>
      handle<Repo>(r),
    ),
  // The repo's panel in Repos & workspaces: PRs synced by state, authors, bot scoring counts. DB only.
  repoOverview: (repoId: number) => get<RepoOverviewResponse>(`/api/repos/${repoId}/overview`),
  // A repo's Code tab: every file on its default branch (`preparing` while Ensemble copies it), and
  // one file's lines at the commit the listing named.
  repoCodeTree: (repoId: number) => get<RepoCodeTreeResponse>(`/api/repos/${repoId}/code/tree`),
  repoCodeFile: (repoId: number, path: string, sha: string) =>
    get<RepoCodeFileResponse>(
      `/api/repos/${repoId}/code/file?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(sha)}`,
    ),
  setFeatureSettings: (settings: FeatureSettings | null) =>
    fetch('/api/me/feature-settings', jsonBody('PUT', { settings } as FeatureSettingsBody)).then((r) =>
      handle<FeatureSettingsResponse>(r),
    ),
  // THE CLAUDE SPEND BUDGET (one per machine; backend ai/budget.ts). Registered only when AI is on.
  // `status.overBudget` ⇒ automatic runs are paused (`status.limitedBy` says by the week or the
  // 5-hour session); a Run click should warn and ask first. `usage` feeds the header's usage item and
  // its popover (Claude's own windows, Limn's runs/tokens this week, the API key's US$), and
  // `usage.weekPctPerUsd` turns a run's `costUsd` into "x% of your week" via the shared
  // `runWeekShareText` on a subscription (null ⇒ API key: show US$; unknown subscription: nothing).
  // The SAME route and the SAME query key serve the header, the meter, the toast and Settings.
  // `setAiBudget({ fiveHourSharePct: null })` returns the 5-hour share to "same as weekly".
  // `provider`: that provider's reading (a per-run pick that is not the default). Absent ⇒ the default's.
  aiBudget: (provider?: AiProviderId) =>
    get<AiBudgetResponse>(provider ? `/api/ai/budget?provider=${provider}` : '/api/ai/budget'),
  setAiBudget: (body: AiBudgetBody) =>
    fetch('/api/ai/budget', jsonBody('PUT', body)).then((r) => handle<AiBudgetResponse>(r)),
  // Settings → AI → Disk space (backend api/routes/storage.ts): the clone cache and its per-run
  // checkouts. Machine-wide. Registered only when AI is on.
  cloneStorage: () => get<CloneStorageResponse>('/api/storage/clones'),
  // The commercial licence (docs/LICENSING.md): DB only, the key checked offline on the server.
  licence: () => get<LicenceStatusResponse>('/api/licence'),
  saveLicence: async (key: string): Promise<LicenceStatusResponse> => {
    const r = await fetch('/api/licence', jsonBody('PUT', { key } satisfies LicenceKeyRequest));
    if (r.status === 400) {
      const body = (await r.json().catch(() => ({}))) as { problem?: LicenceKeyProblem };
      if (body.problem) throw new LicenceKeyRejected(body.problem);
    }
    return handle<LicenceStatusResponse>(r);
  },
  removeLicence: () => fetch('/api/licence', jsonBody('DELETE')).then((r) => handle<LicenceStatusResponse>(r)),
  startLicenceEvaluation: () =>
    fetch('/api/licence/evaluating', jsonBody('POST')).then((r) => handle<LicenceStatusResponse>(r)),
  snoozeLicenceReminder: () => fetch('/api/licence/later', jsonBody('POST')).then((r) => handle<LicenceStatusResponse>(r)),
  // THE TEAM CONFIG (docs/TEAM-CONFIG.md): a workspace defined by a file on GitHub the reader links.
  teamConfig: (workspaceId: number) => get<TeamConfigResponse>(`/api/team-config?${workspaceParam(workspaceId)}`),
  // Every workspace still loading repositories (the toast). DB only.
  teamConfigLoading: () => get<TeamConfigLoadingResponse>('/api/team-config/loading'),
  // Reads the file from GitHub. An invalid file throws a `TeamConfigFileError` listing every problem.
  previewTeamConfig: async (body: TeamConfigPreviewBody) => {
    const r = await fetch('/api/team-config/preview', jsonBody('POST', body));
    if (!r.ok) {
      const b = (await r.clone().json().catch(() => ({}))) as { errors?: unknown };
      if (Array.isArray(b.errors)) {
        const err = await handle<never>(r).catch((e: unknown) => e as ApiError);
        throw new TeamConfigFileError(err.status, err.message, b.errors.filter((x): x is string => typeof x === 'string'));
      }
    }
    return handle<TeamConfigPreviewResponse>(r);
  },
  // 409 when the file changed since the preview (preview again).
  applyTeamConfig: (body: TeamConfigApplyBody) =>
    fetch('/api/team-config/apply', jsonBody('POST', body)).then((r) => handle<TeamConfigApplyResponse>(r)),
  acceptTeamConfig: (workspaceId: number, body: TeamConfigAcceptBody) =>
    fetch(`/api/team-config/accept?${workspaceParam(workspaceId)}`, jsonBody('POST', body)).then((r) => handle<TeamConfigApplyResponse>(r)),
  checkTeamConfig: (workspaceId: number) =>
    fetch(`/api/team-config/check?${workspaceParam(workspaceId)}`, jsonBody('POST')).then((r) => handle<TeamConfigResponse>(r)),
  retryTeamConfig: (workspaceId: number) =>
    fetch(`/api/team-config/retry?${workspaceParam(workspaceId)}`, jsonBody('POST')).then((r) => handle<TeamConfigResponse>(r)),
  moveTeamConfigRepo: (workspaceId: number, repoId: number) =>
    fetch(`/api/team-config/move?${workspaceParam(workspaceId)}`, jsonBody('POST', { repoId })).then((r) => handle<TeamConfigResponse>(r)),
  unlinkTeamConfig: (workspaceId: number) =>
    fetch(`/api/team-config?${workspaceParam(workspaceId)}`, jsonBody('DELETE')).then((r) => handle<TeamConfigResponse>(r)),
  // The workspace as a team config file (DB only; fetched on a press).
  exportTeamConfig: (workspaceId: number) => get<TeamConfigExportResponse>(`/api/team-config/export?${workspaceParam(workspaceId)}`),
  // "Raise a pull request": the reader's PR adding `.ensemble/workspace.json` to one of the workspace's repos.
  // 409 `Changed` (the settings changed since the export: export again) / `Unchanged` (already there).
  raiseTeamConfigPr: (workspaceId: number, body: TeamConfigExportPrBody) =>
    fetch(`/api/team-config/export/pr?${workspaceParam(workspaceId)}`, jsonBody('POST', body)).then((r) => handle<TeamConfigExportPrResponse>(r)),
  // THE AI PROVIDER CHOICE (Settings → AI; backend api/routes/ai-provider.ts). 409 while
  // LIMN_AI_PROVIDER is set (the environment decides). The read side is `/api/me` (`ai.provider`,
  // `ai.providerSetting`): invalidate `['me']` after a write.
  setAiProvider: (value: AiProviderSetting) =>
    fetch('/api/ai/provider', jsonBody('PUT', { value })).then((r) => handle<AiProviderSettingResponse>(r)),
  // THE EFFORT LEVEL (Settings → AI → Effort; same file). `null` ⇒ Default. 409 while REVIEW_EFFORT is
  // set. The read side is `/api/me` (`ai.effortSetting`): invalidate `['me']` after a write.
  setAiEffort: (value: AiEffort | null) =>
    fetch('/api/ai/effort', jsonBody('PUT', { value })).then((r) => handle<AiEffortSettingResponse>(r)),
  // THE RUN PROFILES (Settings → AI → Review / AI Fix / Implement story): the WHOLE object, which
  // replaces the stored one (a block sends the stored others back unchanged).
  setAiRunProfiles: (profiles: AiRunProfiles) =>
    fetch('/api/ai/run-profiles', jsonBody('PUT', { profiles })).then((r) => handle<AiRunProfilesResponse>(r)),
  // "Use my API keys first" (Settings → AI). Only the tick is sent; the keys stay in Limn's environment.
  setAiApiKey: (value: boolean) =>
    fetch('/api/ai/api-key', jsonBody('PUT', { value })).then((r) => handle<AiApiKeySettingResponse>(r)),
  // THE CODEX SIGN-IN for Limn's own Codex home (backend api/routes/ai-codex.ts). POST starts (or
  // joins) one; poll the GET while `login.state === 'waiting'`.
  codexLogin: () => get<CodexLoginResponse>('/api/ai/codex/login'),
  startCodexLogin: (method: CodexLoginMethod = 'browser') =>
    fetch('/api/ai/codex/login', jsonBody('POST', { method })).then((r) => handle<CodexLoginResponse>(r)),
  cancelCodexLogin: () =>
    fetch('/api/ai/codex/login/cancel', jsonBody('POST')).then((r) => handle<CodexLoginResponse>(r)),
  codexLogout: () =>
    fetch('/api/ai/codex/logout', jsonBody('POST')).then((r) => handle<CodexLogoutResponse>(r)),
  // Settings → AI's Remove: the agent is no longer picked and its download is deleted.
  removeAiRuntime: (provider: AiProviderId) =>
    fetch('/api/ai/runtime/remove', jsonBody('POST', { provider })).then((r) => handle<AiRuntimeRemoveResponse>(r)),
  // Workspace review-intelligence "Insights" — the attention CARDS (+ the sprint report). The
  // flow-metric HEADER moved OUT to
  // /api/workspace-metrics, the Retro panel was deleted, and there is no cross-workspace comparison.
  workspaceInsights: (workspaceId: number) =>
    get<WorkspaceInsightsResponse>(withQuery('/api/pro/insights', workspaceParam(workspaceId))),
  // The workspace flow-metric header (DORA-ish tiles + trends) AND the per-repo "where is the work
  // happening?" breakdown, both rendered in the "Flow metrics" section on Reports. One
  // response, one scope, one window; it also echoes the resolved `workspaceId`.
  workspaceMetrics: (workspaceId: number) =>
    get<WorkspaceMetricsResponse>(withQuery('/api/workspace-metrics', workspaceParam(workspaceId))),
  // Open PRs → Merged — every PR merged in the workspace's REPORTING WINDOW, as Open PRs
  // card rows. One scope, one window, echoed.
  mergedPrs: (workspaceId: number) =>
    get<MergedPrsResponse>(withQuery('/api/merged-prs', workspaceParam(workspaceId))),
  // Reports → Stories: every ticket with a PR merged in the window.
  stories: (workspaceId: number) =>
    get<StoriesResponse>(withQuery('/api/stories', workspaceParam(workspaceId))),
  // Reports → AI usage: the ledger over the reporting window + the last 12 weeks (AI on only).
  aiUsageReport: (workspaceId: number) =>
    get<AiUsageReportResponse>(withQuery('/api/ai/usage-report', workspaceParam(workspaceId))),
  // Reports → Download report (docs/AI-ADOPTION-REPORT.md): the figures, DB only. Read on the
  // reader's press, never on mount; the dialog's one AbortController cancels it.
  aiAdoptionReport: (workspaceId: number, opts?: { signal?: AbortSignal }) =>
    get<AiAdoptionReport>(withQuery('/api/reports/ai-adoption', workspaceParam(workspaceId)), opts),
  // One slide's commentary (registered only while AI is on). Any non-'ai' answer or error ⇒ the
  // slide's template wording; the caller never retries.
  adoptionCommentary: (body: AdoptionCommentaryRequest, opts?: { signal?: AbortSignal }) =>
    fetch('/api/reports/ai-adoption/commentary', { ...jsonBody('POST', body), signal: opts?.signal }).then((r) =>
      handle<AdoptionCommentaryResponse>(r),
    ),
  // This Sprint (a fixed tab). The graph GET
  // stamps the workspace as viewed, which is what lets the worker read its sprint at all. Both GETs
  // are DB only.
  sprintGraph: (workspaceId: number) =>
    get<SprintGraphResponse>(withQuery('/api/sprint-graph', workspaceParam(workspaceId))),
  // The cards' change token (DB only; stamps nothing): polled while This Sprint is on screen, and
  // compared with the loaded graph's `changeToken` to suggest a Refresh.
  sprintGraphToken: (workspaceId: number) =>
    get<SprintGraphTokenResponse>(withQuery('/api/sprint-graph/token', workspaceParam(workspaceId))),
  // "Ask Claude about this sprint" (agentic, LOCAL-ONLY): one Haiku answer per turn, grounded in the
  // stored graph; the server caps the turns it reads.
  sprintAsk: (body: SprintAskRequest) =>
    fetch('/api/sprint-graph/ask', jsonBody('POST', body)).then((r) => handle<SprintAskResponse>(r)),
  sprintRefresh: (workspaceId: number) =>
    fetch('/api/sprint-stories/refresh', jsonBody('POST', { workspaceId })).then((r) =>
      handle<SprintRefreshResponse>(r),
    ),
  // The status buckets override; `SPRINT_STATUS_SETTINGS_DEFAULT` resets.
  sprintSetStatuses: (body: SprintStatusesUpdate) =>
    fetch('/api/sprint-stories/statuses', jsonBody('PUT', body)).then((r) => handle<SprintStatusesResponse>(r)),
  // The story view (the ticket tab; core, FREE): one ticket's open / merged / closed PRs as TimelinePr
  // rows, and its stored sprint text + CURRENT brief. Both DB-only.
  ticketPrs: (workspaceId: number, ident: string) =>
    get<TicketPrsResponse>(
      withQuery('/api/ticket-prs', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  ticketStory: (workspaceId: number, ident: string) =>
    get<TicketStoryResponse>(
      withQuery('/api/ticket-story', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  // STORY CHAT (agentic, LOCAL-ONLY; docs/STORY-CHAT.md): quick questions about one story. `prepare`
  // starts (or keeps alive) the story's agent with no model call; `ask` is one model run.
  storyChats: (workspaceId: number, ident: string) =>
    get<StoryChatListResponse>(withQuery('/api/story-chats', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`)),
  storyChat: (chatId: number) => get<StoryChatDetailResponse>(`/api/story-chats/${chatId}`),
  storyChatPrepare: (body: StoryChatPrepareBody) =>
    fetch('/api/story-chats/prepare', jsonBody('POST', body)).then((r) => handle<{ live: StoryChatLive }>(r)),
  storyChatAsk: (body: StoryChatAskBody) =>
    fetch('/api/story-chats/ask', jsonBody('POST', body)).then((r) => handle<StoryChatAskResponse>(r)),
  storyChatStop: (chatId: number) =>
    fetch(`/api/story-chats/${chatId}/stop`, jsonBody('POST')).then((r) => handle<{ stopped: boolean }>(r)),
  storyChatClose: (workspaceId: number, ident: string) =>
    fetch('/api/story-chats/close', jsonBody('POST', { workspaceId, ident })).then((r) => handle<{ closed: true }>(r)),
  storyChatDelete: (chatId: number) =>
    fetch(`/api/story-chats/${chatId}`, jsonBody('DELETE')).then((r) => handle<{ deleted: true }>(r)),
  // The story view's status picker (Jira only) — a TRACKER WRITE. The GET is made when the
  // picker opens (one Jira call); the POST makes the transition the reader picked and settles it.
  ticketTransitions: (workspaceId: number, ident: string) =>
    get<TicketTransitionsResponse>(
      withQuery('/api/ticket-status/transitions', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  setTicketStatus: (workspaceId: number, body: TicketStatusChangeBody) =>
    fetch(withQuery('/api/ticket-status', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<TicketStatusChangeResponse>(r),
    ),
  // The story view's assignee picker (Jira, GitHub Issues, Linear) — a TRACKER WRITE. The GET is made
  // when the picker opens (kept a few minutes on the server); the POST assigns and settles.
  ticketAssignables: (workspaceId: number, ident: string) =>
    get<TicketAssignablesResponse>(
      withQuery('/api/ticket-assignees', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  setTicketAssignee: (workspaceId: number, body: TicketAssignBody) =>
    fetch(withQuery('/api/ticket-assignee', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<TicketAssignResponse>(r),
    ),
  // The build plan's ticket update (Jira only) — the other tracker write: the reader's press, once.
  // The ticket as Limn holds it, for the plan panel's ticket review. DB only.
  ticketUpdateCurrent: (workspaceId: number, ident: string) =>
    get<TicketUpdateCurrent>(
      withQuery('/api/ticket-update/current', workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  updateTicket: (workspaceId: number, body: TicketUpdateBody) =>
    fetch(withQuery('/api/ticket-update', workspaceParam(workspaceId)), jsonBody('POST', body)).then((r) =>
      handle<TicketUpdateResponse>(r),
    ),
  // The story label run (core, agentic, LOCAL-ONLY; one in flight per account; the path keeps the
  // retired Story health prefix). No screen starts it since Story health was removed. The POST is the
  // ONE path that bills; the GET and cancel are account-scoped.
  startStoryLabelRun: (body: StartStoryLabelRunBody) =>
    fetch('/api/story-health/label', jsonBody('POST', body)).then((r) => handle<StoryLabelRunResponse>(r)),
  storyLabelRun: () => get<StoryLabelRunResponse>('/api/story-health/label'),
  cancelStoryLabelRun: () =>
    fetch('/api/story-health/label/cancel', jsonBody('POST')).then((r) => handle<StoryLabelRunResponse>(r)),
  // The attention cards (CORE/free) for the **Pending** rail entry.
  attentionCards: (workspaceId: number) =>
    get<AttentionCardsResponse>(withQuery('/api/attention', workspaceParam(workspaceId))),
  // Pending's one-time "Review your PR with Claude" card, dismissed for good (account-wide).
  dismissReviewSuggestion: () =>
    fetch('/api/me/review-suggestion/dismiss', jsonBody('POST')).then((r) =>
      handle<ReviewSuggestionDismissResponse>(r),
    ),
  // The board's batched liveness sweep — ONE GitHub question for the whole board (2 GraphQL
  // points), so a PR merged by somebody else stops being a card within seconds rather than
  // within an adaptive bucket. A POST because it carries an id LIST in its body (the
  // `reactionLookup` shape); it returns COUNTS, never cards.
  //
  // ⚠ Never call it per card. Fifty cards resolving their own state is the ~200-upstream-calls
  // failure the Pending board is designed around; this route exists so one board is one request.
  attentionLiveness: (workspaceId: number, body: AttentionLivenessBody) =>
    fetch(
      withQuery('/api/attention/liveness', workspaceParam(workspaceId)),
      jsonBody('POST', body),
    ).then((r) => handle<AttentionLivenessResponse>(r)),
  // Pending → "AI reviews" was looked at: the stamp moves to `through` (the newest review the list
  // showed), never back. Sent only while that tab is on screen (useAiReviewsVisit).
  markAiReviewsSeen: (workspaceId: number, body: AiReviewsSeenBody) =>
    fetch(
      withQuery('/api/attention/ai-reviews/seen', workspaceParam(workspaceId)),
      jsonBody('POST', body),
    ).then((r) => handle<AiReviewsSeenResponse>(r)),
  // The daily brief (counts only — plan P3.1/P3.3). `rollup` adds the per-workspace counts (the
  // Workspace badges read them); the narration is a SEPARATE synthesis fetch,
  // never this route.
  dailyBrief: (workspaceId: number, rollup: boolean) =>
    get<DailyBriefResponse>(
      withQuery('/api/daily-brief', workspaceParam(workspaceId), rollup ? 'rollup=1' : undefined),
    ),
  // The Chronology tab (deterministic, no model anywhere behind it): where human review time goes in this
  // workspace, as evidence cells with sample floors, plus a NAMED refusal for every kind that could
  // not clear one. `days` is the window; the server clamps it to [7, 90] rather than trusting it,
  // so a bookmarked value can never widen the scan.

  // `'reporting'` (the panel's default) is the workspace's REPORTING WINDOW, resolved server-side;
  // a number is the fixed 30/60/90-day view.
  // `view` (docs/BOTTLENECKS.md § Two views) overrides the workspace's stored Chronology view for
  // this read; omitted ⇒ the stored one, echoed back as `view`. Key the query on whichever you send.
  flowFindings: (workspaceId: number, window: number | 'reporting' = 'reporting', view?: FlowActorView) =>
    get<FlowResponse>(
      withQuery(
        '/api/flow-findings',
        workspaceParam(workspaceId),
        flowWindowParam(window),
        view ? `view=${view}` : undefined,
      ),
    ),
  // Chronology "Over time": the last 26 weeks of the
  // same ledger, the event markers and a before/after lens per marked week. Fixed span, no window.
  flowTrend: (workspaceId: number, view?: FlowActorView) =>
    get<FlowTrendResponse>(
      withQuery('/api/flow-trend', workspaceParam(workspaceId), view ? `view=${view}` : undefined),
    ),
  // The per-metric PR drill-down behind the flow-metric tiles (loaded on tile click).
  workspaceMetricsDetail: (workspaceId: number) =>
    get<WorkspaceMetricsDetailResponse>(
      withQuery('/api/workspace-metrics/detail', workspaceParam(workspaceId)),
    ),
  // The Insights flow-metric header (tiles + trends) for a SINGLE repo — the per-repo console
  // panel. Metrics-only; tiles render non-clickable there. The route holds a repo id and resolves
  // that repo's OWN workspace server-side, so it takes no `?workspace=`.
  repoWorkspaceMetrics: (repoId: number) =>
    get<RepoWorkspaceMetricsResponse>(`/api/pro/insights/repo/${repoId}/metrics`),
  // (`workspaceComparison` / `GET /api/workspace-metrics/compare` were DELETED with the "Compare
  // workspaces" rail entry; the Reports "By workspace" axis that followed was removed 2026-10-26.)
  // (`sprintReport` / `refreshSprintReport` were REMOVED with `SprintReportCard` (the C7 cut
  // list); the `/api/pro/sprint-report*` plugin routes still exist server-side but have no SPA
  // consumer. `retroReport` / `refreshRetroReport` were REMOVED with the Insights "Retro" panel and its
  // `/api/pro/retro*` routes. The ad-hoc chat that replaced it was removed 2026-10-22.)
  // Repo-scoped Claude review history (all runs per PR, newest-first). Gated on
  // config.claudeReviewEnabled; the response's `enabled` flag reflects that.
  repoClaudeReviews: (repoId: number) =>
    get<RepoClaudeReviewsResponse>(`/api/repos/${repoId}/claude-reviews`),

  // ---- Reports → Period reports: THE series (/api/pro/insights/period-series) ----
  // Every completed period of the last 12 weeks (sprint) or 6 months (month), over ONE repo set,
  // with consecutive like-for-like deltas, each period's lanes and the projection. DB only; nothing
  // in reporting calls a model (the AI write-up was removed 2026-11-08). `grain` is a reading
  // choice on the request, never a stored setting.
  periodSeries: (workspaceId: number, grain: PeriodGrain = 'sprint') =>
    get<PeriodSeriesResponse>(
      withQuery(
        '/api/pro/insights/period-series',
        workspaceParam(workspaceId),
        grain === 'sprint' ? undefined : `grain=${grain}`,
      ),
    ),
  // ---- ML severity/category labels (CORE, FREE TIER — not under /api/pro/) ----------------
  // Both are pure DB reads: the model runs in a background worker on the server, never on a
  // request, so neither of these can spend anything. They answer normally on a deployment with
  // no severity-api configured (empty labels / enabled:false) — the SPA's gate is
  // `useMlSeverityEnabled()` off /api/me, not a 404 from here.
  prMlLabels: (prId: number) => get<PrMlLabelsResponse>(`/api/prs/${prId}/ml-labels`),
  // What each full Limn review said the pushes since the previous one changed (docs/FRONTEND.md
  // § Push summaries). A DB read; the caller gates on `me.ai.enabled`.
  prPushSummaries: (prId: number) => get<PrPushSummariesResponse>(`/api/prs/${prId}/push-summaries`),

  // ---- Emoji reactions (CORE, free tier; GitHub-live, nothing stored) ---------------------
  // Both are POSTs. The LOOKUP is a read wearing a mutating verb because it carries a target
  // LIST in its body (the `POST /api/prs/:id/refresh` precedent) — never call it per comment:
  // it exists to be fed by the microtask batcher in hooks/useReactions.ts, which is what keeps
  // a whole Feed page at one request instead of one per comment.
  reactionLookup: (body: ReactionLookupBody) =>
    fetch('/api/reactions/lookup', jsonBody('POST', body)).then((r) =>
      handle<ReactionLookupResponse>(r),
    ),
  // Toggle one reaction (`add:false` removes). The response is the AUTHORITATIVE post-write
  // group set straight off GitHub's mutation payload, so the caller overwrites its optimistic
  // state with it rather than refetching.
  setReaction: (body: ReactionWriteBody) =>
    fetch('/api/reactions', jsonBody('POST', body)).then((r) =>
      handle<ReactionWriteResponse>(r),
    ),
  // (`botSeverity` and its GET /api/bot-severity route were REMOVED — the merged Bots ROI table
  // reads the severity fold off `getBotAnalytics` instead.)
  // Live state of the background scoring worker. NO workspace parameter on purpose — the worker
  // walks every workspace, so this is account-wide (see MlEnrichmentStatus). Polled by the sync
  // UI so "sync complete" is not claimed while the model is still scoring what the walk fetched.
  mlStatus: () => get<MlEnrichmentStatus>('/api/ml-status'),

  // ---- Per-account reporting settings (`pro_settings`) ----
  // ⚠ WHAT IS LEFT HERE IS ONE READING PREFERENCE PLUS THE BOT TOGGLES. Three things left this
  // route for the WORKSPACE grain and none of them kept an account-level default beneath it: the
  // Slack digest (plugin 0030), and the sprint cadence + the Jira/Linear tracker (plugin 0031).
  // `sprint.cadenceDays` / `sprint.startDate` / `issue` still ride the read shape but are ALWAYS
  // empty, and the PUT schema STRIPS them silently — write `updateWorkspaceProSettings` instead.
  proSettings: () => get<ProSettings>('/api/pro/settings'),
  // ⚠ THERE IS NO `updateProSettings` ANY MORE, AND THE ROUTE IT WROTE IS NOT GONE — it simply has
  // nothing left to write. The comparison-window MODE was the last live field on it and moved to
  // the workspace row in plugin migration 0032 (`WorkspaceProSettingsUpdate.comparisonMode`); the
  // bot Slack-digest flag moved to the delivery row in 0033 (`WorkspaceSlackTargetUpdate.botDigest`).
  // Every remaining key in `ProSettingsUpdate` is STRIPPED by the PUT schema, so a client method
  // for it would be a write that always answers 200 and always changes nothing. Restore it only
  // alongside a field the account grain genuinely owns.

  // ---- The PER-WORKSPACE reporting config (`pro_workspace_settings`) ----
  // ONE route, ONE row: the sprint cadence + phase anchor and the comparison mode. (The Jira/Linear
  // tracker left it for CORE at apiVersion 23 — `workspaceTracker` below.) Properties of the
  // TEAM, so scoped by `?workspace=` like every other
  // scoped route (absent / unknown / another tenant's id all degrade to the account's Default,
  // never a 404). The PUT is a PARTIAL, SECTIONED patch: an omitted section is untouched, which is
  // what lets the two Settings sections keep their own Save buttons without clobbering each other.
  // `sprint.cadenceDays: null` CLEARS the cadence (it nulls the pair, the row survives); an OMITTED `sprint.startDate` keeps the stored anchor, so a
  // cadence-only edit does not silently re-phase the grid.
  workspaceProSettings: (workspaceId: number) =>
    get<WorkspaceProSettings>(
      withQuery('/api/pro/settings/workspace', workspaceParam(workspaceId)),
    ),
  updateWorkspaceProSettings: (workspaceId: number, patch: WorkspaceProSettingsUpdate) =>
    fetch(
      withQuery('/api/pro/settings/workspace', workspaceParam(workspaceId)),
      jsonBody('PUT', patch),
    ).then((r) => handle<WorkspaceProSettings>(r)),

  // ---- SONARCLOUD (CORE, free; docs/SONARCLOUD.md) ----
  // The workspace's SonarCloud settings: organization, whether a token is saved (`hasToken` — the
  // token is WRITE-ONLY and never comes back) and each repo's project key. PATH id ⇒ another
  // tenant's id is a 404. The PUT is a partial patch.
  workspaceSonar: (workspaceId: number) => get<WorkspaceSonarSettings>(`/api/workspaces/${workspaceId}/sonar`),
  updateWorkspaceSonar: (workspaceId: number, patch: WorkspaceSonarUpdate) =>
    fetch(`/api/workspaces/${workspaceId}/sonar`, jsonBody('PUT', patch)).then((r) =>
      handle<WorkspaceSonarSettings>(r),
    ),
  // "Test connection" with the SAVED token. Click-gated (calls SonarCloud).
  checkWorkspaceSonar: (workspaceId: number) =>
    fetch(`/api/workspaces/${workspaceId}/sonar/check`, { method: 'POST' }).then((r) =>
      handle<SonarConnectionCheck>(r),
    ),
  // ---- FIGMA (docs/IMPLEMENT-UI-PLAN.md § 3) ----
  // The workspace's Figma token: `hasToken` only (WRITE-ONLY, never comes back). PATH id ⇒ another tenant's is a 404.
  workspaceFigma: (workspaceId: number) => get<WorkspaceFigmaSettings>(`/api/workspaces/${workspaceId}/figma`),
  updateWorkspaceFigma: (workspaceId: number, patch: WorkspaceFigmaUpdate) =>
    fetch(`/api/workspaces/${workspaceId}/figma`, jsonBody('PUT', patch)).then((r) => handle<WorkspaceFigmaSettings>(r)),
  // "Test token" with the SAVED token. Click-gated (calls Figma).
  checkWorkspaceFigma: (workspaceId: number) =>
    fetch(`/api/workspaces/${workspaceId}/figma/check`, { method: 'POST' }).then((r) => handle<FigmaConnectionCheck>(r)),
  // A PR's STORED snapshot at `head` (or its synced head) — never calls SonarCloud.
  prSonar: (prId: number, head: string | null) =>
    get<SonarPrResponse>(`/api/prs/${prId}/sonar${head ? `?head=${encodeURIComponent(head)}` : ''}`),
  // Read SonarCloud for that head NOW and store it.
  refreshPrSonar: (prId: number, headSha: string | null) =>
    fetch(`/api/prs/${prId}/sonar/refresh`, jsonBody('POST', headSha ? { headSha } : {})).then((r) =>
      handle<SonarPrResponse>(r),
    ),
  // ONE PR comment with the head's SonarCloud findings, once per (PR, head). Never retry on a
  // `visible: false` answer: the comment IS on GitHub.
  postPrSonar: (prId: number, headSha: string) =>
    fetch(`/api/prs/${prId}/sonar/post`, jsonBody('POST', { headSha })).then((r) => handle<SonarPostResponse>(r)),

  // ---- THE ISSUE TRACKER (CORE, free — apiVersion 23; docs/TRACKERS.md) ----
  // The workspace's tracker: provider, base URL, project keys, match scope, and the Jira email +
  // whether a token is saved (`hasToken` — the token is WRITE-ONLY and never comes back). Addressed
  // by PATH id, so another tenant's id is a 404 (like every `/api/workspaces/:id/*` route). The PUT
  // is a PARTIAL patch: an omitted section or key is untouched.
  workspaceTracker: (workspaceId: number) =>
    get<WorkspaceTrackerSettings>(`/api/workspaces/${workspaceId}/tracker`),
  updateWorkspaceTracker: (workspaceId: number, patch: WorkspaceTrackerUpdate) =>
    fetch(`/api/workspaces/${workspaceId}/tracker`, jsonBody('PUT', patch)).then((r) =>
      handle<WorkspaceTrackerSettings>(r),
    ),
  // "Copy from another workspace": the account's OTHER workspaces with a tracker set up (DB only), and
  // the copy itself — server-side, the token in its sealed form (`hasToken` only comes back). A copy
  // onto a workspace that already has a tracker needs `replace: true` (409 TrackerExists without it).
  trackerCopySources: (workspaceId: number) =>
    get<TrackerCopySourcesResponse>(`/api/workspaces/${workspaceId}/tracker/copy-sources`),
  copyWorkspaceTracker: (workspaceId: number, body: TrackerCopyBody) =>
    fetch(`/api/workspaces/${workspaceId}/tracker/copy`, jsonBody('POST', body)).then((r) =>
      handle<WorkspaceTrackerSettings>(r),
    ),
  // Settings → Trackers: the acceptance-criteria field per Jira issue type, from the stored tickets
  // (DB only, no Jira call). PUT sets one type's field (null = Limn's own pick) and answers the list.
  jiraAcFieldSettings: (workspaceId: number) =>
    get<JiraAcFieldSettingsResponse>(`/api/workspaces/${workspaceId}/tracker/ac-fields`),
  setJiraAcFieldSetting: (workspaceId: number, body: JiraAcFieldSettingsBody) =>
    fetch(`/api/workspaces/${workspaceId}/tracker/ac-fields`, jsonBody('PUT', body)).then((r) =>
      handle<JiraAcFieldSettingsResponse>(r),
    ),
  // The OPEN-POINTS field for one issue type ('auto' | 'field' | 'none'); answers the same list. DB only.
  setJiraOpenPointsField: (workspaceId: number, body: JiraOpenPointsFieldBody) =>
    fetch(`/api/workspaces/${workspaceId}/tracker/open-points-fields`, jsonBody('PUT', body)).then((r) =>
      handle<JiraAcFieldSettingsResponse>(r),
    ),
  // The Settings connection check: lists the Jira site's custom fields with the SAVED token.
  // Click-gated (one call to the customer's Jira).
  jiraFields: (workspaceId: number) =>
    get<JiraFieldListResponse>(`/api/workspaces/${workspaceId}/tracker/jira-fields`),
  // The Linear connection check: who the SAVED key is, and which Linear workspace it belongs to.
  // Click-gated (one call to Linear).
  linearCheck: (workspaceId: number) =>
    get<LinearConnectionCheck>(`/api/workspaces/${workspaceId}/tracker/linear-check`),
  // The Notion mapping read: the SAVED database's properties, with the saved token, a suggested
  // mapping, or a refusal sentence. Click-gated (one Notion call, plus ≤ 3 for related databases).
  notionSchema: (workspaceId: number) =>
    get<NotionSchemaResponse>(`/api/workspaces/${workspaceId}/tracker/notion-schema`),
  // One ticket's STORED title / description / criteria / status / assignee — read by the tracker's
  // worker when the PR was received, so this makes no tracker call. The server refuses a key it did
  // not itself detect on this PR, so this is not a general tracker lookup.
  jiraTicket: (prId: number, key: string) =>
    get<JiraTicketDetails>(`/api/prs/${prId}/tracker-ticket?key=${encodeURIComponent(key)}`),
  // Read ONE detected ticket from the tracker again NOW (the worker's path), store it, answer it.
  refreshJiraTicket: (prId: number, key: string) =>
    fetch(
      `/api/prs/${prId}/tracker-ticket/refresh`,
      jsonBody('POST', { key } satisfies JiraTicketRefreshBody),
    ).then((r) => handle<JiraTicketDetails>(r)),
  // The Story check's paste box: ticket URLs or keys, read against the PR's workspace tracker.
  // `link: false` only reads (the chips); `link: true` adds each readable one to the PR.
  resolveTicketRefs: (prId: number, refs: string[], link: boolean) =>
    fetch(
      `/api/prs/${prId}/tracker-ticket/resolve`,
      jsonBody('POST', { refs, link } satisfies import('@pierre-review/shared').ResolveTicketRefsBody),
    ).then((r) => handle<import('@pierre-review/shared').ResolveTicketRefsResponse>(r)),
  // Remove a ticket a person added by hand (`TicketRef.manual`). Only the 'manual' row goes.
  removeManualTicket: (prId: number, key: string) =>
    fetch(`/api/prs/${prId}/tracker-ticket/manual?key=${encodeURIComponent(key)}`, jsonBody('DELETE')).then((r) =>
      handle<{ removed: number }>(r),
    ),
  // The acceptance-criteria field for this ticket's ISSUE TYPE in the PR's workspace (null = back
  // to the default name match). Answers the ticket re-read with it.
  setJiraAcField: (prId: number, key: string, fieldId: string | null) =>
    fetch(
      `/api/prs/${prId}/tracker-ticket/ac-field`,
      jsonBody('PUT', { key, fieldId } satisfies JiraAcFieldBody),
    ).then((r) => handle<JiraTicketDetails>(r)),
  // The Open PRs cards' ticket row: every listed PR's detected tickets (+ stored title, status and
  // assignee) in ONE request for the whole board. At most TICKET_LINKS_MAX_PRS ids (400 over).
  ticketLinks: (prIds: number[]) =>
    fetch('/api/ticket-links', jsonBody('POST', { prIds } satisfies TicketLinksBody)).then((r) =>
      handle<TicketLinksResponse>(r),
    ),
  // The Open PRs ticket stacks' "Merged (n)" panel: every merged PR linked to each listed ticket
  // key, ONE request for the whole board, DB-only. Keys are read on the WORKSPACE's tracker site.
  // At most TICKET_MERGED_PRS_MAX_KEYS keys (the route 400s over).
  ticketMergedPrs: (workspaceId: number, keys: string[]) =>
    fetch(
      `/api/ticket-merged-prs?${workspaceParam(workspaceId)}&keys=${encodeURIComponent(keys.join(','))}`,
    ).then((r) => handle<TicketMergedPrsResponse>(r)),

  // ---- The PER-WORKSPACE Slack digest (packages/pro `workspace_slack_targets`) ----
  // ⚠ ONE WORKSPACE PER CALL — THE ONE IN `?workspace=`. The plural list endpoints
  // (`GET/PUT /api/pro/slack/targets`) are DELETED: Settings configure the workspace the reader is
  // currently in, so there is no selection to submit and no fan-out to perform.
  // The webhook URL is WRITE-ONLY — the GET returns `configured` and never the secret, and an
  // OMITTED `webhookUrl` on the PUT KEEPS the stored one (a form that re-submitted what it was
  // shown would otherwise blank it).
  // ⚠ DELETE IS THE OFF SWITCH AND IT IS A VERB. `cadence: 'off'` pauses and keeps the channel;
  // DELETE removes the row and frees a slot under the cap. All three verbs answer the SAME shape,
  // so one cache key holds the result of each.
  // The PUT 400s with the number in `{message}` when adding a row would pass the cap — every
  // configured workspace is its own billed report on every send, so the cap is a spend bound.
  slackTarget: (workspaceId: number) =>
    get<WorkspaceSlackTargetResponse>(
      withQuery('/api/pro/slack/target', workspaceParam(workspaceId)),
    ),
  updateSlackTarget: (workspaceId: number, patch: WorkspaceSlackTargetUpdate) =>
    fetch(
      withQuery('/api/pro/slack/target', workspaceParam(workspaceId)),
      jsonBody('PUT', patch),
    ).then((r) => handle<WorkspaceSlackTargetResponse>(r)),
  deleteSlackTarget: (workspaceId: number) =>
    fetch(
      withQuery('/api/pro/slack/target', workspaceParam(workspaceId)),
      jsonBody('DELETE'),
    ).then((r) => handle<WorkspaceSlackTargetResponse>(r)),
  // Send a one-off digest for ONE workspace to that workspace's webhook now (the modal's "Send
  // test"). It runs the cron's real billed path, which is why it takes one workspace.
  testSlackDigest: (workspaceId: number) =>
    fetch(
      withQuery('/api/pro/slack/test', workspaceParam(workspaceId)),
      jsonBody('POST'),
    ).then((r) => handle<{ sent: boolean; message?: string }>(r)),

  me: () => get<MeResponse>('/api/me'),
  myTurn: () => get<MyTurnResponse>('/api/my-turn'),
  // Take one My Turn subject off the plate until something newer happens on it, and bring it back.
  // A PR, or a repository for a red default branch; the id is in the path.
  dismissMyTurn: (target: MyTurnDismissTarget) =>
    fetch(`/api/my-turn/dismissals/${target.kind}/${target.id}`, jsonBody('PUT')).then((r) =>
      handle<MyTurnDismissResponse>(r),
    ),
  restoreMyTurn: (target: MyTurnDismissTarget) =>
    fetch(`/api/my-turn/dismissals/${target.kind}/${target.id}`, jsonBody('DELETE')).then((r) =>
      handle<void>(r),
    ),
  // ⚠ `myTurn` is the ONLY my-turn call. Its three siblings — `myTurnDone`, `dismissMyTurn`,
  // `undismissMyTurn` — are deleted with the `my_turn_dismissals` table and its routes: an item
  // leaves this inbox when you ACT on the PR, so there is nothing to mark seen and nothing to
  // restore. `markPrViewed` below is not a replacement: viewing is not acting, and it clears only
  // the "your PRs" section, which is what it has always done.
  markPrViewed: (id: number, sha?: string) =>
    fetch(`/api/prs/${id}/mark-viewed`, jsonBody('POST', sha ? { sha } : {})).then(
      (r) => handle<{ status: string }>(r),
    ),
  markAllViewed: (repoIds?: number[]) =>
    fetch(
      '/api/prs/mark-all-viewed',
      jsonBody('POST', repoIds && repoIds.length > 0 ? { repoIds } : {}),
    ).then((r) => handle<{ status: string; count: number }>(r)),
  dismissPr: (id: number) =>
    fetch(`/api/prs/${id}/dismiss`, jsonBody('POST')).then((r) =>
      handle<{ status: string }>(r),
    ),

  // ---- Claude Review ----
  claudeReview: (prId: number) =>
    get<ClaudeReviewResponse>(`/api/prs/${prId}/claude-review`),
  // ⚠ NO `setClaudeKey` / `claudeKeyStatus`. The BYO Anthropic key is RETIRED — the routes
  // `GET`/`PUT /api/claude-review/key` are gone, and so is the Settings form that drove them.
  // Local Claude Review resolves credentials from an ambient Claude session first (so a
  // subscription pays) and otherwise from the environment's `ANTHROPIC_API_KEY`; both rungs are
  // already reported by `ClaudeReviewResponse.auth`. Do not re-add a method "just to clear the
  // stored key" — an already-stored key is left on disk and simply never read, and a clear route
  // is a write path back to a secret nothing consumes.
  claudeReviewById: (reviewId: number) =>
    get<ClaudeReview>(`/api/claude-reviews/${reviewId}`),
  // No user story and no depth: the router decides the depth, and stories are the ticket review's
  // (`startTicketReview`), a separate run.
  // `provider`: the per-run picker's choice. Absent ⇒ the server's default provider (Settings → AI).
  // `pair`: Claude + Codex (both signed in): Claude first, then Codex; `model` / `provider` ignored.
  // `postMode`: the split button's choice ('post' ⇒ "Review and post"); omitted ⇒ kept in Limn.
  generateClaudeReview: (
    prId: number,
    model: AiPickerModel,
    provider?: AiProviderId,
    pair?: boolean,
    postMode?: ReviewPostMode,
  ) =>
    fetch(
      `/api/prs/${prId}/claude-review`,
      jsonBody('POST', {
        ...(pair ? { pair: true } : provider ? { model, provider } : { model }),
        ...(postMode === 'post' ? { postMode } : {}),
      } satisfies GenerateReviewBody),
    ).then((r) => handle<{ reviewId: number; status: string }>(r)),
  // The Open PRs table's "Claude review" column: the LATEST run for each listed PR, ONE request
  // for the whole table. DB-only; at most CLAUDE_REVIEW_STATES_MAX_IDS ids (the route 400s over).
  claudeReviewStates: (prIds: number[]) =>
    fetch(
      '/api/claude-review/states',
      jsonBody('POST', { prIds } satisfies ClaudeReviewStatesBody),
    ).then((r) => handle<ClaudeReviewStatesResponse>(r)),
  // The thread cards' Claude marker: the latest review's per-thread judgements for every PR on
  // screen, ONE request (hooks/useClaudeThreadJudgements.ts batches the cards). DB-only.
  claudeThreadJudgements: (prIds: number[]) =>
    fetch(
      '/api/claude-review/thread-judgements',
      jsonBody('POST', { prIds } satisfies ClaudeThreadJudgementsBody),
    ).then((r) => handle<ClaudeThreadJudgementsResponse>(r)),
  // Check threads: the light, threads-only Claude pass (local only). Start answers queued /
  // already_running / refused; poll the status every few seconds while queued or running.
  startThreadCheck: (prId: number) =>
    fetch(`/api/prs/${prId}/claude-review/thread-check`, jsonBody('POST', {})).then((r) =>
      handle<StartThreadCheckResponse>(r),
    ),
  threadCheckStatus: (prId: number) =>
    get<ThreadCheckStatusResponse>(`/api/prs/${prId}/claude-review/thread-check`),
  cancelThreadCheck: (prId: number) =>
    fetch(`/api/prs/${prId}/claude-review/thread-check/cancel`, jsonBody('POST', {})).then((r) =>
      handle<{ cancelled: boolean }>(r),
    ),
  // The replies pass: judge only people's replies on Limn's own findings (local only). Its state
  // rides `GET /api/prs/:id/claude-review` (`repliesCheck`). A pass started here never posts.
  startRepliesCheck: (prId: number) =>
    fetch(`/api/prs/${prId}/claude-review/replies`, jsonBody('POST', {})).then((r) =>
      handle<StartRepliesCheckResponse>(r),
    ),
  cancelRepliesCheck: (prId: number) =>
    fetch(`/api/prs/${prId}/claude-review/replies/cancel`, jsonBody('POST', {})).then((r) =>
      handle<{ cancelled: boolean }>(r),
    ),
  claudeReviewStatus: (prId: number) =>
    get<ClaudeReviewStatusResponse>(`/api/prs/${prId}/claude-review/status`),
  // TEAM CLAIMS "Clear": replace the pending Limn line at the PR's head with "Cleared by <you>".
  // ONE GitHub status write; never retried.
  clearTeamClaim: (prId: number, provider: AiProviderId) =>
    fetch(
      `/api/prs/${prId}/claude-review/team-claim/clear`,
      jsonBody('POST', { provider } satisfies ClearTeamClaimBody),
    ).then((r) => handle<ClearTeamClaimResponse>(r)),
  // SEEN: the AI Review tab showed this finished run — retires its "New AI review" My Turn card.
  // Sent once per run, only while the run's `seenAt` is null (hooks/useClaudeReviewSeen.ts).
  markClaudeReviewSeen: (prId: number, reviewId: number) =>
    fetch(`/api/prs/${prId}/claude-review/seen`, jsonBody('POST', { reviewId })).then((r) =>
      handle<{ status: string; stamped: number }>(r),
    ),
  cancelClaudeReview: (prId: number) =>
    fetch(`/api/prs/${prId}/claude-review/cancel`, jsonBody('POST')).then((r) =>
      handle<{ status: string }>(r),
    ),
  updateClaudeReview: (
    reviewId: number,
    body: { userBody?: string; userVerdict?: ClaudeReviewVerdict },
  ) =>
    fetch(`/api/claude-reviews/${reviewId}`, jsonBody('PATCH', body)).then((r) =>
      handle<{ status: string }>(r),
    ),
  updateClaudeFinding: (
    findingId: number,
    body: { included?: boolean; editedBody?: string },
  ) =>
    fetch(`/api/claude-findings/${findingId}`, jsonBody('PATCH', body)).then((r) =>
      handle<{ status: string }>(r),
    ),
  // `reminder: true` = "Post reminder" of a finding already on GitHub (marked as a reminder,
  // linking the first comment). Without it such a finding answers 409 AlreadyPosted.
  postClaudeFinding: (findingId: number, opts: { reminder?: boolean } = {}) =>
    fetch(
      `/api/claude-findings/${findingId}/post`,
      jsonBody('POST', opts.reminder === true ? { reminder: true } : undefined),
    ).then((r) => handle<PostCommentResult>(r)),
  // "Post reply" on a previous-review reply status. The server builds the body and claims the
  // record first, so a second click answers 409, never a second reply.
  postFollowUpReply: (reviewId: number, priorFindingId: number) =>
    fetch(`/api/claude-reviews/${reviewId}/follow-up/${priorFindingId}/reply`, jsonBody('POST')).then((r) =>
      handle<FollowUpReplyResult>(r),
    ),
  // "Mark resolved" on a PR-level follow-up item: the server hides the finding comment as RESOLVED
  // on GitHub, claiming the record first (a second click answers 409).
  resolvePrLevelFinding: (reviewId: number, priorFindingId: number) =>
    fetch(`/api/claude-reviews/${reviewId}/follow-up/${priorFindingId}/resolve`, jsonBody('POST')).then((r) =>
      handle<FollowUpReplyResult>(r),
    ),
  activeClaudeReviews: () =>
    get<ActiveReviewsResponse>('/api/claude-reviews/active'),
  // One entry per PR (its most-recent succeeded review) within the timeline
  // window, for the Claude Reviews history modal.
  listAllClaudeReviews: () =>
    get<ClaudeReviewListResponse>('/api/claude-reviews'),
  postClaudeReview: (
    reviewId: number,
    userVerdict: ClaudeReviewVerdict,
    dryRun = false,
  ) =>
    fetch(
      `/api/claude-reviews/${reviewId}/post${dryRun ? '?dryRun=true' : ''}`,
      jsonBody('POST', { userVerdict }),
    ).then((r) =>
      handle<PostReviewPreview | PostReviewResult>(r),
    ),
  // Claude Review chat: one thread per review (findingId null) and one per finding. The server
  // rebuilds the transcript from stored turns, so only the new question is sent.
  claudeReviewChat: (reviewId: number, findingId: number | null) =>
    get<ClaudeReviewChatResponse>(
      `/api/claude-reviews/${reviewId}/chat${findingId != null ? `?findingId=${findingId}` : ''}`,
    ),
  askClaudeReviewChat: (reviewId: number, body: ClaudeReviewChatBody) =>
    fetch(`/api/claude-reviews/${reviewId}/chat`, jsonBody('POST', body)).then((r) =>
      handle<ClaudeReviewChatAnswer>(r),
    ),
  // Every review run of this PR that has a chat, newest first (read-only history).
  claudeReviewChatHistory: (prId: number) =>
    get<ClaudeReviewChatHistoryResponse>(`/api/prs/${prId}/claude-review-chats`),

  // ---- Ticket review (CORE, local-only): one review per TICKET across every PR on it ----
  // docs/API.md § Ticket review. The live progress is an SSE GET at
  // `/api/ticket-reviews/:id/stream`, read through `sseStream` (hooks/useTicketReview.ts).
  // Start: `{prId}` (every ticket the PR is on) or `{prId, ident}` (one). 202 with one outcome per
  // ticket.
  // Stop a queued or running story check; 404 when it is not queued or running any more.
  cancelTicketReview: (runId: number) =>
    fetch(`/api/ticket-reviews/${runId}/cancel`, jsonBody('POST')).then((r) => handle<{ status: string }>(r)),
  startTicketReview: (body: StartTicketReviewBody) =>
    fetch('/api/ticket-reviews', jsonBody('POST', body)).then((r) =>
      handle<StartTicketReviewResponse>(r),
    ),
  // Every ticket the PR is on, each with its latest run and whether that run is current.
  prTicketReviews: (prId: number) =>
    get<PrTicketReviewsResponse>(`/api/prs/${prId}/ticket-reviews`),
  ticketReview: (id: number) => get<TicketReview>(`/api/ticket-reviews/${id}`),
  // "Confirmed by hand" (docs/API.md § Criterion confirmations): the run's (workspace, ticket) statements, DB only.
  // Local to this machine: nothing goes to the tracker or GitHub.
  criterionConfirmations: (runId: number) => get<CriterionConfirmationsResponse>(`/api/ticket-reviews/${runId}/confirmations`),
  confirmCriterion: (runId: number, ref: string) =>
    fetch(`/api/ticket-reviews/${runId}/confirmations`, jsonBody('POST', { ref } satisfies ConfirmCriterionBody)).then((r) =>
      handle<CriterionConfirmationsResponse>(r),
    ),
  withdrawCriterionConfirmation: (runId: number, confirmationId: number) =>
    fetch(`/api/ticket-reviews/${runId}/confirmations/${confirmationId}`, jsonBody('DELETE')).then((r) =>
      handle<CriterionConfirmationsResponse>(r),
    ),
  // Batched currency for the Open PRs ticket stacks: ONE request for the board, at most
  // TICKET_REVIEW_STATES_MAX idents (the route 400s over, never truncates). DB-only.
  // PR references in the Review tab's prose → local PR ids. ONE batch per pane, only the refs the
  // pane could not resolve from data already on screen; at most PR_REF_RESOLVE_MAX (400 over). DB-only.
  // The open-tabs hover card: every PR tab's stored facts in ONE batch (hooks/usePrTabSummaries.ts).
  // DB-only; at most PR_TAB_SUMMARIES_MAX ids (the route 400s over).
  prTabSummaries: (prIds: number[]) =>
    fetch('/api/prs/tab-summaries', jsonBody('POST', { prIds } satisfies PrTabSummariesBody)).then((r) =>
      handle<PrTabSummariesResponse>(r),
    ),
  resolvePrRefs: (refs: PrRefQuery[]) =>
    fetch('/api/prs/resolve', jsonBody('POST', { refs } satisfies ResolvePrRefsBody)).then((r) =>
      handle<ResolvePrRefsResponse>(r),
    ),
  ticketReviewStates: (idents: string[]) =>
    fetch(
      '/api/ticket-reviews/states',
      jsonBody('POST', { idents } satisfies TicketReviewStatesBody),
    ).then((r) => handle<TicketReviewStatesResponse>(r)),
  // Post every not-yet-posted story gap whose target is `targetPrId` (its owner PR, else the PR
  // being viewed) as ONE PR comment. ⚠ A response with `visible: false` and a non-null `commentId`
  // IS on GitHub: never retry it (a retry double-posts); a second post is a 409 AlreadyPosted.
  postStoryGaps: (ticketReviewId: number, viewedPrId: number, targetPrId: number) =>
    fetch(
      `/api/ticket-reviews/${ticketReviewId}/post`,
      jsonBody('POST', { viewedPrId, targetPrId } satisfies PostStoryGapsBody),
    ).then((r) => handle<PostStoryGapsResponse>(r)),

  // ---- CI review (CORE, local-only): why checks failed on a PR's head, a run of its own ----
  // docs/API.md § CI review. Live progress is an SSE GET at `/api/ci-reviews/:id/stream`, read
  // through `sseStream` (hooks/useCiReview.ts). DB-only reads except the start.
  startCiReview: (body: StartCiReviewBody) =>
    fetch('/api/ci-reviews', jsonBody('POST', body)).then((r) => handle<StartCiReviewResponse>(r)),
  prCiReview: (prId: number) => get<PrCiReviewResponse>(`/api/prs/${prId}/ci-review`),
  ciReview: (id: number) => get<CiReview>(`/api/ci-reviews/${id}`),
  // Batched currency for Open PRs and the Pending cards: ONE request per board, at most
  // CI_REVIEW_STATES_MAX ids (the route 400s over, never truncates).
  ciReviewStates: (prIds: number[]) =>
    fetch('/api/ci-reviews/states', jsonBody('POST', { prIds } satisfies CiReviewStatesBody)).then((r) =>
      handle<CiReviewStatesResponse>(r),
    ),

  // ---- DESIGN DIAGRAMS (CORE, local-only): a Sonnet run of its own after each finished review ----
  // docs/API.md § Design diagrams. Both GETs read STORED rows; the two Redraws queue one run each.
  prSequenceDiagrams: (prId: number) => get<PrSequenceDiagramsResponse>(`/api/prs/${prId}/sequence-diagrams`),
  redrawPrSequenceDiagram: (prId: number) =>
    fetch(`/api/prs/${prId}/sequence-diagrams/redraw`, { method: 'POST' }).then((r) =>
      handle<RedrawSequenceDiagramResponse>(r),
    ),
  storySequenceDiagram: (ident: string) =>
    get<TicketSequenceDiagramResponse>(`/api/sequence-diagrams/story?ident=${encodeURIComponent(ident)}`),
  redrawStorySequenceDiagram: (ident: string) =>
    fetch('/api/sequence-diagrams/story/redraw', jsonBody('POST', { ident } satisfies RedrawStoryDiagramBody)).then((r) =>
      handle<RedrawSequenceDiagramResponse>(r),
    ),

  // ---- CHECK A STORY AGAINST THE DOCS (CORE, local-only; docs/API.md § Check a story against the docs) ----
  // The GET reads the STORED run (no model, no tracker call); the POST queues one on a click.
  storyDocsAlignment: (workspaceId: number, ident: string) =>
    get<StoryDocsAlignmentResponse>(`/api/docs/story-alignment?${workspaceParam(workspaceId)}&ident=${encodeURIComponent(ident)}`),
  startStoryDocsAlignment: (body: StartStoryDocsAlignmentBody) =>
    fetch('/api/docs/story-alignment', jsonBody('POST', body)).then((r) => handle<StartStoryDocsAlignmentResponse>(r)),

  // ---- REFERENCE DOCS (CORE, local-only; docs/REFERENCE-DOCS.md, docs/API.md § Reference docs) ----
  // Every read is the workspace's stored library; only upload / url / rebuild / chat run a model.
  referenceDocs: (workspaceId: number) => get<ReferenceDocsResponse>(`/api/docs?${workspaceParam(workspaceId)}`),
  // The file IS the body (no multipart): octet-stream, the name URI-encoded in X-Limn-Filename.
  uploadReferenceDoc: (workspaceId: number, file: File) =>
    fetch(`/api/docs/upload?${workspaceParam(workspaceId)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream', 'x-limn-filename': encodeURIComponent(file.name) },
      body: file,
    }).then((r) => handle<ReferenceDocMutationResponse>(r)),
  // `crawlDepth` absent / null = this page only; 1-3 = follow links that many hops (same site).
  addReferenceDocUrl: (workspaceId: number, url: string, crawlDepth?: number | null) =>
    fetch(
      '/api/docs/url',
      jsonBody('POST', { workspaceId, url, ...(crawlDepth ? { crawl: { depth: crawlDepth } } : {}) } satisfies AddReferenceDocUrlBody),
    ).then((r) =>
      handle<ReferenceDocMutationResponse>(r),
    ),
  // A Confluence page (+ child pages, `childDepth` 1-3) as ONE document (docs/REFERENCE-DOCS.md § Wiki sources).
  addReferenceDocWiki: (workspaceId: number, url: string, childDepth?: number | null) =>
    fetch(
      '/api/docs/wiki',
      jsonBody('POST', { workspaceId, url, ...(childDepth ? { childDepth } : {}) } satisfies AddReferenceDocWikiBody),
    ).then((r) => handle<ReferenceDocMutationResponse>(r)),
  // THE ADD-DOCUMENTS WIZARD: a wiki page and EVERY page below it (or the whole wiki at its home),
  // counted first by the preflight; a GitHub repository folder's text documents, its folders counted first.
  addReferenceDocWikiTree: (workspaceId: number, url: string) =>
    fetch('/api/docs/wiki', jsonBody('POST', { workspaceId, url, tree: true } satisfies AddReferenceDocWikiBody)).then((r) =>
      handle<ReferenceDocMutationResponse>(r),
    ),
  preflightWikiDocs: (workspaceId: number, url: string) =>
    fetch('/api/docs/wiki/preflight', jsonBody('POST', { workspaceId, url } satisfies WikiPreflightBody)).then((r) =>
      handle<WikiPreflightResponse>(r),
    ),
  preflightGithubDocs: (workspaceId: number, repo: string) =>
    fetch('/api/docs/github/preflight', jsonBody('POST', { workspaceId, repo } satisfies GithubDocsPreflightBody)).then((r) =>
      handle<GithubDocsPreflightResponse>(r),
    ),
  addReferenceDocGithub: (workspaceId: number, repo: string, path: string) =>
    fetch('/api/docs/github', jsonBody('POST', { workspaceId, repo, path } satisfies AddReferenceDocGithubBody)).then((r) =>
      handle<ReferenceDocMutationResponse>(r),
    ),
  // Docs folders found in the workspace's repositories: Add queues one build per chosen folder (the
  // reader's yes — nothing is built before it); "Not now" hides the card for DOCS_OFFER_SNOOZE_DAYS.
  // `from: 'wizard'` = the add-documents wizard's "From your repositories".
  addDocsOffers: (workspaceId: number, ids: number[], from?: 'card' | 'wizard') =>
    fetch('/api/docs/offers/add', jsonBody('POST', { workspaceId, ids, ...(from ? { from } : {}) } satisfies RepoDocsOffersBody)).then((r) =>
      handle<RepoDocsOffersAddResponse>(r),
    ),
  // The wizard's "From your repositories": the offer's check over every repository of the workspace
  // (GitHub reads for repositories not looked at recently). Click-gated: the wizard's Next runs it.
  checkDocsFolders: (workspaceId: number) =>
    fetch('/api/docs/offers/check', jsonBody('POST', { workspaceId } satisfies RepoDocsCheckBody)).then((r) =>
      handle<RepoDocsCheckResponse>(r),
    ),
  dismissDocsOffers: (workspaceId: number, ids: number[]) =>
    fetch('/api/docs/offers/dismiss', jsonBody('POST', { workspaceId, ids } satisfies RepoDocsOffersBody)).then((r) =>
      handle<RepoDocsOffersDismissResponse>(r),
    ),
  // A wiki document: check the wiki now; only changed pages are read and only changed sections summarised.
  refreshReferenceDoc: (docId: number) =>
    fetch(`/api/docs/${docId}/refresh`, jsonBody('POST')).then((r) => handle<ReferenceDocMutationResponse>(r)),
  // PATH id ⇒ another tenant's workspace is a 404. The token is write-only: never in an answer.
  wikiCredentials: (workspaceId: number) => get<WikiCredentialsSettings>(`/api/workspaces/${workspaceId}/wiki-credentials`),
  setWikiCredentials: (workspaceId: number, body: WikiCredentialsUpdate) =>
    fetch(`/api/workspaces/${workspaceId}/wiki-credentials`, jsonBody('PUT', body)).then((r) => handle<WikiCredentialsSettings>(r)),
  // No body ⇒ Confluence (the route's default); `provider` names the wiki to test.
  checkWikiCredentials: (workspaceId: number, provider?: WikiProviderId) =>
    fetch(`/api/workspaces/${workspaceId}/wiki-credentials/check`, jsonBody('POST', provider ? { provider } : undefined)).then((r) =>
      handle<WikiCredentialsCheckResponse>(r),
    ),
  rebuildReferenceDoc: (docId: number) =>
    fetch(`/api/docs/${docId}/rebuild`, jsonBody('POST')).then((r) => handle<ReferenceDocMutationResponse>(r)),
  cancelReferenceDoc: (docId: number) =>
    fetch(`/api/docs/${docId}/cancel`, jsonBody('POST')).then((r) => handle<ReferenceDocMutationResponse>(r)),
  deleteReferenceDoc: (docId: number) =>
    fetch(`/api/docs/${docId}`, jsonBody('DELETE')).then((r) => handle<{ deleted: true; id: number }>(r)),
  referenceDocTree: (workspaceId: number, docId: number | null) =>
    get<ReferenceDocTreeResponse>(
      `/api/docs/tree?${workspaceParam(workspaceId)}${docId != null ? `&doc=${docId}` : ''}`,
    ),
  // `path` is library-relative and server-validated (a strict grammar; anything else is a 400).
  referenceDocSection: (workspaceId: number, path: string) =>
    get<ReferenceDocSectionResponse>(`/api/docs/section?${workspaceParam(workspaceId)}&path=${encodeURIComponent(path)}`),
  // The library's search box: DB only (docs/REFERENCE-DOCS.md § Search).
  searchReferenceDocs: (workspaceId: number, q: string, sort: DocsSearchSort, page: number) =>
    get<DocsSearchResponse>(
      `/api/docs/search?${workspaceParam(workspaceId)}&q=${encodeURIComponent(q)}&sort=${sort}&page=${page}`,
    ),
  askReferenceDocs: (body: ReferenceDocsChatBody) =>
    fetch('/api/docs/chat', jsonBody('POST', body)).then((r) => handle<ReferenceDocsChatResponse>(r)),
  referenceDocsConversations: (workspaceId: number) =>
    get<ReferenceDocsConversationsResponse>(`/api/docs/chats?${workspaceParam(workspaceId)}`),
  referenceDocsConversation: (workspaceId: number, conversationId: string) =>
    get<ReferenceDocsConversationResponse>(
      `/api/docs/chats/${encodeURIComponent(conversationId)}?${workspaceParam(workspaceId)}`,
    ),
  deleteReferenceDocsConversation: (workspaceId: number, conversationId: string) =>
    fetch(`/api/docs/chats/${encodeURIComponent(conversationId)}?${workspaceParam(workspaceId)}`, jsonBody('DELETE')).then(
      (r) => handle<{ deleted: number }>(r),
    ),
  // PATH id ⇒ another tenant's workspace is a 404.
  referenceDocsSettings: (workspaceId: number) =>
    get<ReferenceDocsSettings>(`/api/workspaces/${workspaceId}/docs-settings`),
  setReferenceDocsSettings: (workspaceId: number, docsInReview: boolean) =>
    fetch(
      `/api/workspaces/${workspaceId}/docs-settings`,
      jsonBody('PUT', { docsInReview } satisfies SetReferenceDocsSettingsBody),
    ).then((r) => handle<ReferenceDocsSettings>(r)),

  // ---- Related repos (Settings → Workspace). PATH ids ⇒ another tenant's workspace is a 404. ----
  relatedRepos: (workspaceId: number) =>
    get<RelatedReposResponse>(`/api/workspaces/${workspaceId}/related-repos`),
  setRelatedRepos: (workspaceId: number, repoId: number, relatedRepoIds: number[]) =>
    fetch(
      `/api/workspaces/${workspaceId}/related-repos/${repoId}`,
      jsonBody('PUT', { relatedRepoIds } satisfies SetRelatedReposBody),
    ).then((r) => handle<RelatedReposResponse>(r)),

  // ---- AI Fix ----
  aiFix: (prId: number) => get<AiFixResponse>(`/api/pro/prs/${prId}/ai-fix`),
  // THE AUTO FIX QUEUE (DB only): the AI Review tab's line + the PR's auto fixes; the auto fixes toast.
  autoFixPanel: (prId: number) => get<AutoFixPanelResponse>(`/api/pro/prs/${prId}/ai-fix/auto`),
  autoFixActive: (workspaceId: number) => get<AutoFixActiveResponse>(withQuery('/api/pro/ai-fixes/auto-active', workspaceParam(workspaceId))),
  aiFixStatus: (prId: number) =>
    get<AiFixStatusResponse>(`/api/pro/prs/${prId}/ai-fix/status`),
  // The fix picker: every item a review-seeded fix would include, with stable keys + defaults.
  // null ⇒ no review named: the latest succeeded review's picker, else the CI-only preview (409
  // ReviewUnavailable when there is neither).
  aiFixPreview: (prId: number, sourceReviewId: number | null) =>
    get<AiFixPickerPreview>(
      sourceReviewId == null
        ? `/api/pro/prs/${prId}/ai-fix/preview`
        : `/api/pro/prs/${prId}/ai-fix/preview?sourceReviewId=${sourceReviewId}`,
    ),
  startAiFix: (prId: number, body: GenerateFixBody) =>
    fetch(`/api/pro/prs/${prId}/ai-fix`, jsonBody('POST', body)).then((r) =>
      handle<{ fixId: number; status: string }>(r),
    ),
  // "START NOW": a press waiting behind the fix of another PR of the same ticket starts at once (202 queued, or
  // waiting for a free sandbox only). 404 NotWaiting when nothing of that kind waits.
  startAiFixNow: (prId: number) =>
    fetch(`/api/pro/prs/${prId}/ai-fix/start-now`, jsonBody('POST')).then((r) =>
      handle<{ fixId: number | null; status: string }>(r),
    ),
  cancelAiFix: (prId: number) =>
    fetch(`/api/pro/prs/${prId}/ai-fix/cancel`, jsonBody('POST')).then((r) =>
      handle<{ status: string }>(r),
    ),
  // PLAN FIRST (manual only): the session boots in chat mode over the same body, makes a plan and waits
  // for Start fix (`approveAiFixPlan`).
  startAiFixPlan: (prId: number, body: GenerateFixBody) =>
    fetch(`/api/pro/prs/${prId}/ai-fix/plan`, jsonBody('POST', body)).then((r) =>
      handle<{ fixId: number; status: string }>(r),
    ),
  // Start fix (Plan first): the session moves to build mode; `text` (optional) goes with it.
  approveAiFixPlan: (fixId: number, body: { text?: string } = {}) =>
    fetch(aiFixSessionPath('planApprove', fixId), jsonBody('POST', body)).then((r) =>
      handle<{ fixId: number; status: string }>(r),
    ),
  // AI FIX'S WORKSPACE SESSION (docs/SANDBOX.md § AI Fix sessions; paths: shared AI_FIX_SESSION_API). The
  // start's 202 is followed on `aiFixSessionStreamUrl` (SandboxSessionStreamEvent frames, read through
  // `sseStream`). A message is one more turn in the SAME session; "Start fix" is `approveAiFixPlan`.
  aiFixMessage: (fixId: number, body: SandboxSessionMessageBody) =>
    fetch(aiFixSessionPath('message', fixId), jsonBody('POST', body)).then((r) => handle<{ fixId: number; status: 'queued' }>(r)),
  aiFixDiscard: (fixId: number) =>
    fetch(aiFixSessionPath('discard', fixId), jsonBody('POST')).then((r) => handle<{ status: 'discarded' }>(r)),
  aiFixResume: (fixId: number) =>
    fetch(aiFixSessionPath('resume', fixId), jsonBody('POST')).then((r) => handle<{ fixId: number; status: 'queued' }>(r)),
  aiFixAllow: (fixId: number, body: SandboxNetworkAllowBody) =>
    fetch(aiFixSessionPath('networkAllow', fixId), jsonBody('POST', body)).then((r) => handle<SandboxNetworkAllowResponse>(r)),
  aiFixSessionStreamUrl: (fixId: number) => aiFixSessionPath('sessionStream', fixId),
  // Push a fix as-is (synchronous, never a force push) → the full result.
  pushAiFix: (fixId: number, body: AiFixPushBody) =>
    fetch(`/api/pro/ai-fixes/${fixId}/push`, jsonBody('POST', body)).then((r) =>
      handle<AiFixPushResult>(r),
    ),

  // ---- "Implement story" (docs/STORY-BUILD.md; every path is shared STORY_BUILD_API): read, diff, push, discard ----
  // The ticket's latest session + the earlier ones (DB only).
  storyBuildFor: (workspaceId: number, ident: string) =>
    get<StoryBuildForTicketResponse>(
      withQuery(storyBuildPath('list'), workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`),
    ),
  storyBuild: (id: number) => get<StoryBuild>(storyBuildPath('one', { id })),
  // THE TEAM CLAIM (docs/STORY-BUILD.md § The team claim): a teammate building the ticket (a live GitHub
  // read, cached on the server), and Clear (a lapsed claim, or the reader's own from another computer).
  storyBuildClaim: (workspaceId: number, ident: string) =>
    get<StoryBuildClaimResponse>(withQuery(storyBuildPath('claim'), workspaceParam(workspaceId), `ident=${encodeURIComponent(ident)}`)),
  clearStoryBuildClaim: (workspaceId: number, ident: string) =>
    fetch(storyBuildPath('claimClear'), jsonBody('POST', { workspaceId, ident } satisfies StoryBuildClaimClearBody)).then((r) =>
      handle<StoryBuildClaimResponse>(r),
    ),
  // The stored patch, fetched only when the reader opens the diff.
  // `target: 'main'`: a HOTFIX build's main fix (docs/STORY-BUILD.md § Hotfix builds).
  storyBuildRepoDiff: (id: number, repoId: number, target: 'release' | 'main' = 'release') =>
    get<StoryBuildDiffResponse>(target === 'main' ? withQuery(storyBuildPath('repoDiff', { id, repoId }), 'target=main') : storyBuildPath('repoDiff', { id, repoId })),
  // Push one repository / every unpushed ready one (in build order). Draft unless `draft === false`.
  pushStoryBuildRepo: (id: number, repoId: number, body: StoryBuildPushBody) =>
    fetch(storyBuildPath('repoPush', { id, repoId }), jsonBody('POST', body)).then((r) =>
      handle<StoryBuildPushResponse>(r),
    ),
  pushStoryBuildAll: (id: number, body: StoryBuildPushBody) =>
    fetch(storyBuildPath('pushAll', { id }), jsonBody('POST', body)).then((r) => handle<StoryBuildPushResponse>(r)),
  // Plan first: one planned PR's patch (against the PR before it), and its push (a stacked PR needs the one before it).
  storyBuildPrDiff: (id: number, prId: number) => get<StoryBuildPrDiffResponse>(storyBuildPath('prDiff', { id, prId })),
  pushStoryBuildPr: (id: number, prId: number, body: StoryBuildPushBody) =>
    fetch(storyBuildPath('prPush', { id, prId }), jsonBody('POST', body)).then((r) => handle<StoryBuildPushResponse>(r)),
  // The review loop's switch, the old alias route (the tab now writes `loop/settings`).
  setStoryBuildAutoPush: (id: number, body: StoryBuildAutoPushBody) =>
    fetch(storyBuildPath('autoPush', { id }), jsonBody('POST', body)).then((r) => handle<StoryBuildAutoPushResponse>(r)),
  // "Approve the plan automatically" (docs/STORY-BUILD.md § Approve automatically) and the ticket step after it.
  setStoryBuildAutoApprove: (id: number, on: boolean) =>
    fetch(storyBuildPath('autoApprove', { id }), jsonBody('POST', { on })).then((r) => handle<StoryBuildAutoApproveResponse>(r)),
  setStoryBuildTicketReview: (id: number, done: boolean) =>
    fetch(storyBuildPath('ticketReview', { id }), jsonBody('POST', { done })).then((r) => handle<StoryBuildTicketReviewResponse>(r)),
  // "How to test" after a build: the build tab's pointer was opened or dismissed.
  // "Post screenshots to the ticket" (Jira): the reader's ONE press; the server claims it before the first write.
  postStoryBuildScreens: (id: number) =>
    fetch(storyBuildPath('screensPost', { id }), jsonBody('POST', {})).then((r) => handle<StoryBuildScreensPostResponse>(r)),
  setStoryBuildHowToTestSeen: (id: number) =>
    fetch(storyBuildPath('howToTestSeen', { id }), jsonBody('POST', {})).then((r) => handle<StoryBuildHowToTestSeenResponse>(r)),
  // THE BUILDS TOAST: the workspace's running builds and the ones at a gate.
  // HOTFIX: each repository's latest release (the hotfix base) and whether "Treat as a hotfix" is offered. DB only.
  storyBuildHotfixBases: (workspaceId: number) =>
    get<StoryBuildHotfixBasesResponse>(withQuery(storyBuildPath('hotfixBases'), workspaceParam(workspaceId))),
  storyBuildActivity: (workspaceId: number) => get<StoryBuildActivityResponse>(withQuery(storyBuildPath('active'), workspaceParam(workspaceId))),
  // THE REVIEW LOOP (docs/STORY-BUILD.md § The review loop): the loop now, its switch + rounds, Continue, Stop.
  storyBuildLoop: (id: number) => get<StoryBuildLoopRouteResponse>(storyBuildPath('loop', { id })),
  setStoryBuildLoop: (id: number, body: StoryBuildLoopSettingsBody) =>
    fetch(storyBuildPath('loopSettings', { id }), jsonBody('POST', body)).then((r) => handle<StoryBuildLoopRouteResponse>(r)),
  continueStoryBuildLoop: (id: number, body: StoryBuildLoopContinueBody = {}) =>
    fetch(storyBuildPath('loopContinue', { id }), jsonBody('POST', body)).then((r) => handle<StoryBuildLoopRouteResponse>(r)),
  stopStoryBuildLoop: (id: number) =>
    fetch(storyBuildPath('loopStop', { id }), jsonBody('POST')).then((r) => handle<StoryBuildLoopRouteResponse>(r)),
  discardStoryBuild: (id: number) =>
    fetch(storyBuildPath('discard', { id }), jsonBody('POST')).then((r) => handle<StoryBuildDiscardResponse>(r)),

  // ---- "Implement story" as a WORKSPACE SESSION (docs/SANDBOX.md § Sessions; shared SANDBOX_SESSION_API) ----
  // Start boots a sandbox: 202 {outcome:'started'} · 200 {outcome:'already_open'}; 409 NoRuntime /
  // TooManySessions. Follow it on `…/stream` (SandboxSessionStreamEvent frames). Push, the per-repository
  // diff and Discard are the calls above.
  startStorySession: (body: SandboxSessionStartBody) =>
    fetch(storyBuildPath('list'), jsonBody('POST', body)).then((r) => handle<StoryBuildStartResponse>(r)),
  // One chat turn (after Start build, one build turn). 409 AgentBusy while a turn runs.
  sendStorySessionMessage: (id: number, body: SandboxSessionMessageBody) =>
    fetch(sandboxSessionPath('messages', id), jsonBody('POST', body)).then((r) => handle<SandboxSessionActionResponse>(r)),
  // Stop the running turn.
  interruptStorySession: (id: number) =>
    fetch(sandboxSessionPath('interrupt', id), jsonBody('POST')).then((r) => handle<{ status: 'stopping' | 'idle' }>(r)),
  // Start build: the ticket is read again, then one build turn; the patches are stored when it ends.
  startStorySessionBuild: (id: number, body: SandboxSessionBuildBody = {}) =>
    fetch(sandboxSessionPath('build', id), jsonBody('POST', body)).then((r) => handle<SandboxSessionActionResponse>(r)),
  // The Network panel's Allow buttons (a reader's click, never automatic).
  allowStorySessionHost: (id: number, body: SandboxNetworkAllowBody) =>
    fetch(sandboxSessionPath('networkAllow', id), jsonBody('POST', body)).then((r) => handle<SandboxNetworkAllowResponse>(r)),
  // Every repository's stored patch, fetched only when the reader opens the changes.
  storySessionDiff: (id: number) => get<SandboxSessionDiffResponse>(sandboxSessionPath('diff', id)),
  // Boot a closed session again from its stored patches.
  resumeStorySession: (id: number) =>
    fetch(sandboxSessionPath('resume', id), jsonBody('POST')).then((r) => handle<SandboxSessionActionResponse>(r)),
  // PLAN FIRST (docs/STORY-BUILD.md § Plan first; shared BUILD_PLAN_API). One earlier revision (the history
  // list); Agree / Keep the story / clear (DB only, no turn; answers the plan view); Reply (a revision
  // turn); Approve and start (the build turn). 409 PlanStale when the plan moved on.
  storyBuildPlanRevision: (id: number, revision: number) =>
    get<BuildPlanRevisionResponse>(withQuery(buildPlanPath('plan', id), `revision=${revision}`)),
  decideStoryBuildPlan: (id: number, body: BuildPlanDecisionBody) =>
    fetch(buildPlanPath('decisions', id), jsonBody('POST', body)).then((r) => handle<BuildPlanView>(r)),
  replyStoryBuildPlan: (id: number, body: BuildPlanReplyBody) =>
    fetch(buildPlanPath('reply', id), jsonBody('POST', body)).then((r) => handle<SandboxSessionActionResponse>(r)),
  approveStoryBuildPlan: (id: number, body: BuildPlanApproveBody) =>
    fetch(buildPlanPath('approve', id), jsonBody('POST', body)).then((r) => handle<SandboxSessionActionResponse>(r)),

  // ---- Bot triage (CORE, deterministic, no AI) ----
  //
  // THE BOT OBJECT IS ONE ROW per `(account, WORKSPACE, actor)` — `workspace_reviewers`. It
  // replaced BOTH `repo_reviewers` (the judgement, per repo) and `account_reviewers` (identity +
  // price, per account): with one workspace as the only scope, all three facts are about the same
  // key, so a second table would key on the identical columns and be joined at every call site.
  //
  //   PATCH /api/bot-reviewers/:userId                        automated / role / kind / label
  //   PUT   /api/bot-reviewers/:userId/cost                    monthlyUsd
  //   DELETE /api/bot-reviewers/:userId/judgement?workspaceId= automated+role back to auto
  //   DELETE /api/bot-reviewers/:userId/identity?workspaceId=  kind+label back to auto, PRICE KEPT
  //
  // ⚠ TWO WRITE ROUTES, SPLIT BY MUTABILITY — NOT BY GRAIN. With one grain the old three-route
  // split has nothing left to defend against, but `automated`/`role`/`kind`/`label` are all
  // RE-DERIVABLE (a wrong write is repaired by the next classification pass or by a reset) while
  // `monthly_cents` is derivable by NOTHING and is money. Cost keeps its own route so that no
  // combined body can address the column at all — the same structural guarantee the two-table split
  // used to provide, with one fewer table. Do not fold it into the PATCH.
  //
  // ⚠ THE TWO PROVENANCE FLAGS ARE STILL INDEPENDENT, and they are now the ONLY thing doing the job
  // the table boundary used to do: `source` owns automated/role/confidence/reasons, `identitySource`
  // owns kind/label. A UI that offers ONE "Reset to auto" for both, or a call that stamps one while
  // the user edited the other, brings back the exact bug the 0042/0043 split existed to kill —
  // inside a single row this time, where no table boundary is left to catch it.
  //
  // ⚠ EVERY WRITE HERE IS WORKSPACE-WIDE. The old per-repo PATCH could honestly promise "this
  // leaves your other repos alone"; nothing here can. A control rendered in a repo-shaped context
  // must say so in its copy.
  //
  // ⚠ READS DEGRADE, WRITES 404. `?workspace=` on a read resolves an unknown/foreign id to the
  // caller's Default. A write NAMES the row it edits, so its `workspaceId` must never silently land
  // somewhere else: the server 404s instead — one status for unknown user / unknown-or-foreign
  // workspace / no footprint there, deliberately, so it is never an existence oracle.

  // The listing: one `WorkspaceReviewer` per actor in the workspace, each carrying its judgement,
  // identity, price and the evidence behind them (including `repoFootprints[]`, the real blast
  // radius of an edit that is workspace-wide by design), plus the repo ids the listing covered.
  //
  // `workspaceId` decides the VERDICT; `repoIds` only narrows which repos' footprints are shown,
  // bounded by the workspace's membership server-side. THEY NO LONGER COMPETE — the old "repoIds
  // WINS, so omit the scope" rule is gone, because they answer different questions and both are
  // sent.
  //
  // ⚠ THE ACCOUNT-WIDE CONSUMERS (the bot colour map, the feed's vendor tag, the Threads-tab vendor
  // filter) MUST NAME A WORKSPACE TOO. Identity is per workspace now: `kind`/`label` set in
  // workspace A do not carry into B. Passing no scope used to mean "the whole roster"; there is no
  // such request any more, and reading an arbitrary workspace's identity is the single most
  // dangerous mistake available on this surface. Scoped and unscoped-by-repo responses must not
  // share a cache key either — see `detectedReviewersQueryKey`, now three segments.
  botReviewers: (workspaceId: number, repoIds?: number[] | null) =>
    get<DetectedReviewersResponse>(
      withQuery('/api/bot-reviewers', workspaceParam(workspaceId), repoIdsParam(repoIds)),
    ),
  // The four RE-DERIVABLE fields of one row. `workspaceId` is REQUIRED and rides in the BODY: the
  // workspace is part of the row's key, not a filter over it. All four value fields are OPTIONAL
  // (absent = leave the stored value alone) but a body carrying NONE of them 400s — an opinion-free
  // patch would stamp a provenance flag on the strength of an empty request and freeze detection.
  //
  // `automated`/`role` stamp `source: 'manual'`; `kind`/`label` stamp `identitySource: 'manual'`.
  // ⚠ A ROLE-ONLY PATCH THEREFORE PINS `automated` TOO. That is the deliberate trade: not stamping
  // it would let the next classification pass re-derive `role` from the login seed and silently
  // revert the edit. The pin is visible (`isManualOverride`) and undoable (the judgement reset).
  //
  // ⚠ IT CANNOT CARRY A PRICE — `WorkspaceReviewerPatchBody` has no cost field and the handler's
  // `set:` object has no cost key.
  //
  // Answers with the written row, so a caller can render the result without waiting for the
  // listing refetch.
  setWorkspaceReviewer: (userId: number, body: WorkspaceReviewerPatchBody) =>
    fetch(`/api/bot-reviewers/${userId}`, jsonBody('PATCH', body)).then((r) =>
      handle<WorkspaceReviewer>(r),
    ),
  // THE WAY BACK TO AUTO for the JUDGEMENT half, in one workspace: hands
  // `automated`/`role`/`confidence`/`reasons` back to detection and re-derives in the same request.
  // It is the only way back — flipping `automated` by hand re-stamps `source: 'manual'`, leaving
  // the row just as pinned.
  //
  // ⚠ AN UPDATE, NOT A ROW DELETE, which is why it answers **200 with the re-derived
  // `WorkspaceReviewer`** and not the old 204: the row also holds the identity and the price, so
  // deleting it would take both with it. `workspaceId` rides in the QUERY STRING because a DELETE
  // body is stripped by enough intermediaries not to be a place for a required field.
  //
  // ⚠ IT TOUCHES NEITHER THE IDENTITY NOR THE PRICE. Different provenance flag, different route.
  // Offer it only where `isManualOverride` is true — resetting an already-auto row does nothing.
  resetReviewerJudgement: (userId: number, workspaceId: number) =>
    fetch(
      `/api/bot-reviewers/${userId}/judgement?workspaceId=${workspaceId}`,
      jsonBody('DELETE'),
    ).then((r) => handle<WorkspaceReviewer>(r)),
  // THE WAY BACK TO AUTO for the IDENTITY half, in one workspace: clears the human-set kind/label,
  // sets `identitySource` back to 'auto', and re-derives immediately (a clear WITHOUT the re-derive
  // would leave the bot nameless and colourless until something else overwrote it, so "Reset name"
  // would read as "delete the vendor"). 200 with the re-derived row.
  //
  // ⚠ IT KEEPS THE PRICE. `monthly_cents` shares this row but is not a classification opinion —
  // say so in the UI copy, because "reset" otherwise reads as "delete everything".
  //
  // ⚠ IT TOUCHES NO JUDGEMENT FIELD. Naming a vendor is not a statement about how it behaves, and
  // stamping `source` from here would freeze auto-classification for the whole workspace.
  //
  // ⚠ ITS BLAST RADIUS IS ONE WORKSPACE, not the account. The same actor's rows elsewhere keep
  // their own names — that is the accepted consequence of the per-workspace grain.
  resetReviewerIdentity: (userId: number, workspaceId: number) =>
    fetch(
      `/api/bot-reviewers/${userId}/identity?workspaceId=${workspaceId}`,
      jsonBody('DELETE'),
    ).then((r) => handle<WorkspaceReviewer>(r)),
  // What this bot costs per month IN THIS WORKSPACE. `monthlyUsd` is REQUIRED and NULLABLE so
  // `undefined` is not a third meaning: a number sets it (0 is a real price — "we pay nothing"),
  // null CLEARS it. PUT, not PATCH: one field, no "leave it alone" state to express.
  //
  // ⚠ CLEARING IS A COLUMN WRITE, NOT A ROW DELETE — the row also carries the judgement and the
  // identity.
  //
  // ⚠ THE PRICE IS PER WORKSPACE, like every other attribute on the row. Editing it here leaves the
  // same actor's rows in other workspaces alone, and they may legitimately hold different numbers;
  // nothing reconciles them and nothing is meant to. The editor's copy says "Price for this
  // Workspace" so the scope of the edit is on screen. Within ONE workspace there is exactly one row
  // per actor, so a total there is a plain sum — ACROSS workspaces it is not a sum at all (six
  // workspaces each listing a $120 CodeRabbit is either six subscriptions or one seen six ways, and
  // the app must not assert which), so no surface may add them up.
  //
  // Bounds `[0, 21474836.47]` + `multipleOf 0.01` are enforced server-side: that is the int4-cents
  // ceiling where the dialects stop agreeing (Postgres RAISES `integer out of range`; SQLite
  // accepts it happily), so an out-of-range value 400s rather than succeeding locally and 500ing in
  // cloud.
  setReviewerCost: (userId: number, body: ReviewerCostBody) =>
    fetch(`/api/bot-reviewers/${userId}/cost`, jsonBody('PUT', body)).then((r) =>
      handle<WorkspaceReviewer>(r),
    ),
  // Per-reviewer bot ROI / utilisation analytics over the chosen window (threads / acted-on % /
  // untouched / verdict / trend). Cost is SERVER-resolved onto each row from that actor's row IN
  // THIS WORKSPACE (`costMonthlyUsd`); a null there is FINAL.
  //
  // ⚠ `workspaceId` decides WHO COUNTS AS A BOT, `repoIds` only narrows WHICH DATA IS MEASURED, and
  // both are sent. The old "a repo scope wins, so omit the team scope" rule is gone: they answered
  // the same question at two grains and could disagree, which is what let one screen show two
  // contradictory bot-only answers. The narrowing is bounded by the workspace's membership
  // server-side, so it can never reach outside the scope.
  //
  // ⚠ Never sum `costMonthlyUsd` across workspaces. Within this workspace's rows it is a plain sum.
  //
  // `bounds` (the People report) refines the enum window to a REAL period (epoch ms, half-open)
  // — server-validated: only-together, ordered, span-capped, else 400. It narrows what is
  // MEASURED only; the workspace still decides who counts as a bot.
  botAnalytics: (
    window: BotWindowKind,
    workspaceId: number,
    repoIds?: number[] | null,
    bounds?: { fromMs: number; toMs: number },
  ) =>
    get<BotAnalyticsResponse>(
      withQuery(
        '/api/bot-analytics',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
        bounds ? `fromMs=${bounds.fromMs}` : undefined,
        bounds ? `toMs=${bounds.toMs}` : undefined,
      ),
    ),
  // The Bots "What they're flagging" AI summary (Haiku) — the revived Themes report, merged
  // with the deterministic Bots layer. GET is a pure cache read; the refresh POST is the only
  // billing path. `repoIds` narrows the DATA to the per-repo Bots console tab (membership ∩
  // narrow server-side) — sent whenever the array exists, INCLUDING empty (repoIdsParam).
  botThemes: (window: BotWindowKind, workspaceId: number, repoIds?: number[] | null) =>
    get<BotThemesResponse>(
      withQuery(
        '/api/pro/bot-themes',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
      ),
    ),
  botThemesRefresh: (window: BotWindowKind, workspaceId: number, repoIds?: number[] | null) =>
    fetch(
      withQuery(
        '/api/pro/bot-themes/refresh',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
      ),
      jsonBody('POST'),
    ).then((r) => handle<BotThemesResponse>(r)),
  // Bot behaviour analytics (TTFR / LoC-to-comments / week×hour heatmap / follow-ups). Same
  // window/workspace/repoIds wiring as botAnalytics — both scope parameters
  // are sent. `botUserId` narrows the whole response to ONE bot (the per-bot depth drill-down
  // tab, plan P1.1/C1) — the server admits only ids in the workspace's review-role set.
  botBehaviour: (
    window: BotWindowKind,
    workspaceId: number,
    repoIds?: number[] | null,
    botUserId?: number | null,
  ) =>
    get<BotBehaviourResponse>(
      withQuery(
        '/api/pro/bot-behaviour',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
        botUserId != null ? `botUserId=${botUserId}` : undefined,
      ),
    ),
  // The PEER COHORT distributions: the bundled `bot_monitor.benchmark_fit` artifact
  // from packages/ml, projected. ⚠ NO WORKSPACE PARAMETER AND NO `workspaceId` ECHO — deliberate:
  // the artifact is identical for every tenant and names no repository and no actor, so there is
  // no scope to narrow and no cross-tenant surface. Nothing about the caller reaches the response.
  //
  // `cells` selects `vendor:band` cohorts (at most BOT_BENCHMARK_MAX_CELLS — the server 400s over
  // the cap rather than truncating, because a truncated list reads as "those cohorts do not
  // exist"). Omit it for the manifest alone, which is what the picker needs.
  botBenchmark: (cells?: Array<{ vendor: string; band: number }>) =>
    get<BotBenchmarkResponse>(
      withQuery(
        '/api/pro/bot-benchmark',
        cells && cells.length > 0
          ? `cells=${encodeURIComponent(cells.map((c) => `${c.vendor}:${c.band}`).join(','))}`
          : undefined,
      ),
    ),
  // The CUSTOMER side of the benchmark: the caller's own (repository × vendor) metric
  // vector, folded over the CORPUS's populations, placed in an activity band and compared against
  // the cell. ⚠ A SIBLING OF `botBenchmark`, NOT AN OPTION ON IT — the cohort response is identical
  // for every tenant and takes no scope; this one IS tenant data, so it is workspace-scoped and
  // echoes `workspaceId`, and its rate tier is argued from a database fold rather than a response
  // body. `repoIds` narrows the DATA only (server-side it is intersected with the workspace's
  // membership); send it whenever the array exists, INCLUDING when empty.
  botBenchmarkPlacement: (workspaceId: number, repoIds?: number[]) =>
    get<BotBenchmarkPlacementResponse>(
      withQuery(
        '/api/pro/bot-benchmark/placement',
        `workspace=${workspaceId}`,
        repoIds ? `repoIds=${repoIds.join(',')}` : undefined,
      ),
    ),
  // The ONE synthesis endpoint (plan P2.1): GET = the free cached read + stale flag (never
  // generates); POST = the only billing path. One params builder for both verbs so the row the
  // POST writes and the row the GET reads can never be addressed differently.
  synthesis: (p: SynthesisRequestParams) =>
    get<SynthesisResponse>(withQuery('/api/pro/synthesis', ...synthesisQueryParts(p))),
  synthesisGenerate: (p: SynthesisRequestParams) =>
    fetch(withQuery('/api/pro/synthesis', ...synthesisQueryParts(p)), jsonBody('POST')).then(
      (r) => handle<SynthesisResponse>(r),
    ),
  // Chronology's pointers. ONE builder for both verbs so the POST writes the
  // row the GET reads: the workspace and the Chronology window. The GET never generates; the POST
  // is the only billing path.
  flowPointers: (workspaceId: number, window: number | 'reporting') =>
    get<FlowPointersResponse>(
      withQuery('/api/pro/flow-pointers', workspaceParam(workspaceId), flowWindowParam(window)),
    ),
  flowPointersGenerate: (workspaceId: number, window: number | 'reporting') =>
    fetch(
      withQuery('/api/pro/flow-pointers', workspaceParam(workspaceId), flowWindowParam(window)),
      jsonBody('POST'),
    ).then((r) => handle<FlowPointersResponse>(r)),
  // "What the bots are flagging" — the drill-down behind every tile and chip of the Bots rail's
  // ML totals strip. ONE route, one `select=` discriminator, paginated by an OPAQUE cursor.
  //
  // ⚠ IT MUST BE CALLED WITH THE SAME (window, workspaceId, repoIds) TRIPLE THE STRIP WAS
  // MEASURED AT. The response's `total` is the tile's number by construction — the server re-runs
  // the strip's own windowed label scan and the SAME JS fold, then slices — so a drill-down opened
  // at a different scope would silently contradict the number the user just clicked.
  //
  // The cursor is opaque: feed `nextCursor` back verbatim and never parse it (today it encodes an
  // offset into the folded population, because that population is a JS fold over a JSON column no
  // portable SQL predicate can express; a later keyset switch must not be a wire break).
  botFlagging: (p: {
    selector: BotFlaggingSelector;
    refine: BotFlaggingRefine;
    window: BotWindowKind;
    workspaceId: number;
    repoIds?: number[] | null;
    limit: number;
    cursor?: string | null;
  }) => {
    // Selector-specific fragments. Only the two parameterised arms carry a payload; `findings`,
    // `summaries` and `overlap` are fully described by `select=` alone.
    const selectorParts: string[] =
      p.selector.kind === 'severity'
        ? [`severities=${encodeURIComponent(p.selector.severities.join(','))}`]
        : p.selector.kind === 'category'
          ? [`category=${encodeURIComponent(p.selector.category)}`]
          : [];
    // Refinement. The cell's two halves travel together or not at all (a half-specified cell is
    // not a narrowing the server can honour), and 'none' is a real vendor-axis value meaning
    // "the bot declared nothing" — not an absent parameter.
    //
    // `authorUserIds` is the bot narrowing the inflation index opens: a CSV of `users.id`s (one
    // for a bar, the whole summed set for the card's "View all N →"), declared on the route's
    // schema as a STRING and parsed with `parseIntList` — the `repoIds` precedent.
    //
    // ⚠ `!= null`, NEVER `.length > 0` — the same rule `repoIdsParam` follows. An empty set means
    // "no bots" and must reach the server as a PRESENT-but-empty parameter (which the handler maps
    // to an empty page); dropping the key instead would widen it to every bot, which is exactly
    // the "the button promised 359, the list showed 612" failure this list shape exists to close.
    // It must also be DECLARED on the schema at all: Fastify's `removeAdditional` drops an unknown
    // key silently and answers 200, so the two sides of this parameter are worth keeping in step.
    const refineParts: string[] = [
      p.refine.cell
        ? `cellVendor=${encodeURIComponent(p.refine.cell.vendor)}&cellOurs=${encodeURIComponent(
            p.refine.cell.ours,
          )}`
        : '',
      p.refine.disagree ? `disagree=${encodeURIComponent(p.refine.disagree)}` : '',
      p.refine.authorUserIds != null ? `authorUserIds=${p.refine.authorUserIds.join(',')}` : '',
    ];
    return get<BotFlaggingResponse>(
      withQuery(
        '/api/bot-analytics/flagging',
        `select=${encodeURIComponent(p.selector.kind)}`,
        ...selectorParts,
        ...refineParts,
        `window=${encodeURIComponent(p.window)}`,
        workspaceParam(p.workspaceId),
        repoIdsParam(p.repoIds),
        `limit=${p.limit}`,
        p.cursor ? `cursor=${encodeURIComponent(p.cursor)}` : '',
      ),
    );
  },
  // ── Bot comment VOLUME (CORE, free, deterministic) ────────────────────────────────────────
  // "How much does each bot say on a PR" — the ROI table's per-bot average, and the PR-size chart.
  // Both fold the SAME server-side scan, so the column and the chart cannot disagree about a number.
  // (The paginated `/api/bot-analytics/volume/prs` list was removed 2026-11-20.)
  //
  // ⚠ THE POPULATION IS PRs **MERGED** IN THE WINDOW, open ones excluded (measured: 686 merged vs
  // 997 opened over 180d on one repo here — a ~45% difference). Any caption written against these
  // numbers has to say "merged".
  //
  // ⚠ CALL BOTH WITH THE SAME (window, workspaceId, repoIds) TRIPLE. The size chart explains the
  // column's own number; measured at a different scope it would silently contradict it.
  botVolume: (window: BotWindowKind, workspaceId: number, repoIds?: number[] | null) =>
    get<BotVolumeResponse>(
      withQuery(
        '/api/bot-analytics/volume',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
      ),
    ),
  // The Behaviour tab's PR-size-vs-volume chart: the five LOC-bucket means over the WHOLE scope
  // plus one point per SIZED merged PR. Same (window, workspaceId, repoIds) triple as the one
  // above — a third scope would put a differently-measured chart beside the column it explains.
  //
  // ⚠ The response's `buckets` are DENSE (all five present, `prs: 0` and `avgComments: null` on an
  // empty one) and its `unsizedPrs` counts merged PRs that are in NEITHER `points` nor any bucket.
  // Both have to survive into the rendering — see `lib/botVolumeSize.ts`.
  botVolumeScatter: (window: BotWindowKind, workspaceId: number, repoIds?: number[] | null) =>
    get<BotVolumeScatterResponse>(
      withQuery(
        '/api/bot-analytics/volume/scatter',
        `window=${encodeURIComponent(window)}`,
        workspaceParam(workspaceId),
        repoIdsParam(repoIds),
      ),
    ),
  // Cross-bot dedup + consensus/conflict clusters for a PR (≥2 automated reviewers of
  // distinct kinds on the same path/line window).
  prBotDedup: (prId: number) => get<BotDedupResponse>(`/api/prs/${prId}/bot-dedup`),
  // Per-PR bot behaviour — each automated reviewer's on-PR timeline + vs-typical comparison.
  prBotBehaviour: (prId: number) =>
    get<PrBotBehaviourResponse>(`/api/prs/${prId}/bot-behaviour`),
  // Workspace-wide "clear the stale-bot backlog": one row per PR with ≥1 likely-addressed
  // automated-reviewer thread in the scope (uncapped), and the confirm-gated resolve below.
  // `workspaceId` decides who counts as a bot; `repoIds` only narrows which PRs are listed.
  resolvableBotThreads: (workspaceId: number, repoIds?: number[] | null) =>
    get<ResolvableThreadPrsResponse>(
      withQuery('/api/bot-threads/resolvable', workspaceParam(workspaceId), repoIdsParam(repoIds)),
    ),
  // Resolve the explicit reviewed thread ids (the server re-derives eligibility ∩ this list). The
  // caller chunks a large selection into ≤500-id POSTs; the response aggregates per chunk.
  //
  // ⚠ `ScopeResolveBotThreadsBody.workspaceId` IS REQUIRED, AND IT MUST BE THE SAME ID THE LISTING
  // ABOVE WAS FETCHED WITH — that is what makes "the listing and the resolve agree" structural
  // rather than a convention. Its predecessor carried an optional `repoIds` while the listing was
  // resolved from a team scope, so a reviewer marked automated only under a per-team override had
  // its threads offered and then found ineligible: the route resolved 0 with no error anywhere.
  // The body carries no `repoIds` on purpose — the user ticked these ids explicitly, and narrowing
  // them a second time could only silently drop some of them.
  scopeResolveBotThreads: (body: ScopeResolveBotThreadsBody) =>
    fetch('/api/bot-threads/resolve', jsonBody('POST', body)).then((r) =>
      handle<ResolveBotThreadsResult>(r),
    ),
};
