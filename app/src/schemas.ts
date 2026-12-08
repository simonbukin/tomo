// GENERATED from the ts-rs types by scripts/gen-schemas.mjs. DO NOT EDIT.
// Run: pnpm gen:schemas
import { z } from "zod";
import { type LayoutNode } from "./generated";

export const actionActivitySchema = z.union([z.literal("action_started"), z.literal("action_stopped"), z.literal("action_completed"), z.literal("action_crashed")]);

export const actionModeSchema = z.union([z.literal("pane"), z.literal("external")]);

export const actionShowSchema = z.union([z.literal("topbar"), z.literal("menu")]);

export const actionDefSchema = z.object({
    id: z.string(),
    label: z.string(),
    command: z.string(),
    mode: actionModeSchema,
    show: actionShowSchema,
    shortcut: z.string().nullable()
});

export const actionSetSchema = z.object({
    worktree_id: z.string(),
    actions: z.array(actionDefSchema),
    error: z.string().nullable(),
    from_repo: z.boolean(),
    adopted: z.any().optional()
});

export const activityKindSchema = z.string();

export const agentKindSchema = z.union([z.literal("claude"), z.literal("codex"), z.literal("pi"), z.literal("opencode")]);

export const activityQuerySchema = z.object({
    limit: z.number().nullable(),
    before_ms: z.number().nullable(),
    worktree_id: z.string().nullable(),
    needs_me: z.boolean()
});

export const agentCommandSchema = z.object({
    command: z.string(),
    args: z.array(z.string())
});

export const agentStateSchema = z.union([z.literal("working"), z.literal("waiting"), z.literal("done"), z.literal("idle"), z.literal("dead"), z.literal("exited"), z.literal("unknown")]);

export const authoritySchema = z.union([z.literal("lifecycle"), z.literal("report"), z.literal("screen"), z.literal("heuristic"), z.literal("unknown")]);

export const subagentSchema = z.object({
    id: z.string().nullable(),
    label: z.string(),
    description: z.string().nullable(),
    state: agentStateSchema,
    started_at_ms: z.number(),
    updated_at_ms: z.number()
});

export const sleepSchema = z.union([z.literal("asleep"), z.literal("waking")]);

export const agentReportSchema = z.object({
    pane_id: z.string(),
    kind: agentKindSchema,
    state: agentStateSchema.nullable(),
    session_ref: z.string().nullable(),
    authority: authoritySchema,
    at_ms: z.number()
});

export const agentSessionSchema = z.object({
    kind: agentKindSchema,
    id: z.string(),
    title: z.string().nullable(),
    branch: z.string().nullable(),
    updated_at_ms: z.number(),
    turns: z.number(),
    path: z.string()
});

export const agentSpawnSchema = z.object({
    kind: agentKindSchema,
    worktree_id: z.string().nullable(),
    cwd: z.string().nullable(),
    tab_id: z.string().nullable(),
    split_from: z.string().nullable(),
    resume: z.string().nullable(),
    new_tab: z.boolean(),
    extra_args: z.array(z.string())
});

export const archiveResultSchema = z.object({
    worktree_id: z.string(),
    branch: z.string().nullable(),
    checkpoint_commit: z.string().nullable()
});

export const attentionLevelSchema = z.union([z.literal("attention"), z.literal("info")]);

export const attentionKindSchema = z.union([z.literal("waiting"), z.literal("checkpoint"), z.literal("crash")]);

export const branchSchema = z.object({
    name: z.string(),
    remote: z.string().nullable(),
    upstream: z.string().nullable(),
    committed_at_ms: z.number()
});

export const fileChangeSchema = z.union([z.literal("modified"), z.literal("added"), z.literal("deleted"), z.literal("renamed"), z.literal("conflicted"), z.literal("untracked")]);

export const checkStateSchema = z.union([z.literal("success"), z.literal("failure"), z.literal("pending"), z.literal("error"), z.literal("expected")]);

export const checkpointModeSchema = z.union([z.literal("checkpoint"), z.literal("require_clean"), z.literal("discard")]);

export const checkpointSpecSchema = z.object({
    message: z.string(),
    url: z.string().nullable(),
    title: z.string().nullable(),
    worktree_id: z.string().nullable(),
    pane_id: z.string().nullable()
});

export const notificationSettingsSchema = z.object({
    desktop: z.boolean(),
    sounds: z.boolean(),
    dock_badge: z.boolean()
});

export const predictiveEchoSchema = z.union([z.literal("off"), z.literal("auto"), z.literal("always")]);

export const issueLevelSchema = z.union([z.literal("warning"), z.literal("error")]);

export const coreActivitySchema = z.union([z.literal("agent_started"), z.literal("agent_waiting"), z.literal("agent_exited"), z.literal("checkpoint_created"), z.literal("checkpoint_resolved"), z.literal("state_changed"), z.literal("tags_changed"), z.literal("archived"), z.literal("restored"), z.literal("hook_failed")]);

export const diagnosticLevelSchema = z.union([z.literal("info"), z.literal("warning"), z.literal("error")]);

export const dropPlaceSchema = z.union([z.literal("center"), z.literal("left"), z.literal("right"), z.literal("top"), z.literal("bottom")]);

export const editorTargetSchema = z.object({
    path: z.string(),
    line: z.number(),
    col: z.number(),
    diff: z.boolean()
});

export const errorCodeSchema = z.union([z.literal("bad_request"), z.literal("not_found"), z.literal("conflict"), z.literal("git"), z.literal("io"), z.literal("unsupported"), z.literal("internal"), z.literal("aborted")]);

export const activityEventSchema = z.object({
    id: z.string(),
    kind: activityKindSchema,
    occurred_at_ms: z.number(),
    worktree_id: z.string().nullable(),
    pane_id: z.string().nullable(),
    agent_kind: agentKindSchema.nullable(),
    title: z.string(),
    detail: z.string().nullable(),
    payload: z.unknown(),
    attention_id: z.string().nullable()
});

export const repoSchema = z.object({
    id: z.string(),
    path: z.string(),
    name: z.string(),
    exists: z.boolean(),
    remote_url: z.string().nullable(),
    worktree_parent: z.string().optional().nullable(),
    branch_prefix: z.string().optional().nullable()
});

export const worktreeMetadataSchema = z.object({
    display_name: z.string().nullable(),
    tags: z.array(z.string()),
    icon: z.string().optional()
});

export const agentPresenceSchema = z.object({
    pane_id: z.string(),
    worktree_id: z.string(),
    kind: agentKindSchema,
    state: agentStateSchema,
    session_ref: z.string().nullable(),
    authority: authoritySchema,
    updated_at_ms: z.number(),
    pid: z.number().nullable(),
    estimated: z.boolean(),
    seen: z.boolean(),
    subagents: z.array(subagentSchema).optional(),
    sleep: sleepSchema.optional(),
    activity: z.string().optional()
});

export const attentionItemSchema = z.object({
    id: z.string(),
    worktree_id: z.string(),
    pane_id: z.string().nullable(),
    level: attentionLevelSchema,
    message: z.string(),
    created_at_ms: z.number(),
    viewed_at_ms: z.number().nullable(),
    kind: attentionKindSchema,
    url: z.string().nullable(),
    agent_kind: agentKindSchema.nullable(),
    resolved_at_ms: z.number().nullable()
});

export const worktreeResourcesSchema = z.object({
    worktree_id: z.string(),
    cpu_percent: z.number(),
    rss_bytes: z.number(),
    process_count: z.number()
});

export const noticeLevelSchema = z.union([z.literal("info"), z.literal("warning"), z.literal("error")]);

export const messageFromSchema = z.object({
    reply_to: z.string(),
    space: z.string()
});

export const townUnlockSchema = z.object({
    slug: z.string(),
    worktree_id: z.string(),
    repo_id: z.string(),
    unlocked_at_ms: z.number()
});

export const pullRequestSchema = z.object({
    number: z.number(),
    title: z.string(),
    url: z.string(),
    state: z.string(),
    draft: z.boolean(),
    review_decision: z.string().nullable(),
    mergeable: z.string().nullable(),
    checks_passed: z.number(),
    checks_failed: z.number(),
    checks_pending: z.number(),
    fetched_at_ms: z.number(),
    head: z.string(),
    tickets: z.array(z.string()),
    updated_at_ms: z.number(),
    touched_ms: z.number()
});

export const hookRunSchema = z.object({
    event: z.string(),
    command: z.string(),
    worktree_id: z.string().nullable(),
    started_at_ms: z.number(),
    duration_ms: z.number(),
    exit_code: z.number().nullable(),
    ok: z.boolean(),
    output_tail: z.string()
});

export const themeFileSchema = z.object({
    name: z.string(),
    label: z.string(),
    scheme: z.string(),
    css: z.string(),
    builtin: z.boolean()
});

export const diagnosticSchema = z.object({
    at_ms: z.number(),
    level: diagnosticLevelSchema,
    source: z.string(),
    message: z.string()
});

export const systemStatsSchema = z.object({
    at_ms: z.number(),
    cpu_percent: z.number(),
    memory_used_bytes: z.number(),
    memory_total_bytes: z.number(),
    gpu_percent: z.number().nullable(),
    vram_used_bytes: z.number().nullable(),
    vram_total_bytes: z.number().nullable(),
    daemon_rss_bytes: z.number(),
    top_worktree: worktreeResourcesSchema.nullable()
});

export const searchSourceSchema = z.union([z.literal("file"), z.literal("terminal"), z.literal("session"), z.literal("activity")]);

export const fileDiffSchema = z.object({
    path: z.string(),
    diff: z.string(),
    insertions: z.number(),
    deletions: z.number(),
    binary: z.boolean()
});

export const fileTextSchema = z.object({
    path: z.string(),
    content: z.string(),
    version: z.string(),
    mtime_ms: z.number()
});

export const fileWrittenSchema = z.object({
    version: z.string(),
    mtime_ms: z.number()
});

export const forwardStateSchema = z.union([z.literal("starting"), z.literal("on"), z.literal("waiting"), z.literal("failed")]);

export const forwardViaSchema = z.union([z.literal("line"), z.literal("ssh")]);

export const fsEntrySchema = z.object({
    name: z.string(),
    rel_path: z.string(),
    is_dir: z.boolean(),
    size: z.number(),
    modified_ms: z.number()
});

export const gitHubActivitySchema = z.literal("pr_merged");

export const gitSummarySchema = z.object({
    branch: z.string().nullable(),
    head: z.string(),
    detached: z.boolean(),
    dirty: z.boolean(),
    files_changed: z.number(),
    untracked: z.number(),
    conflicts: z.number(),
    insertions: z.number(),
    deletions: z.number(),
    ahead: z.number().nullable(),
    behind: z.number().nullable(),
    upstream: z.string().nullable()
});

export const helloSchema = z.object({
    protocol: z.number(),
    version: z.string(),
    daemon_pid: z.number(),
    session_id: z.string(),
    machine_id: z.string().nullable(),
    machine_name: z.string().nullable(),
    features: z.array(z.string()).optional()
});

export const hookAgentSchema = z.object({
    kind: agentKindSchema,
    state: agentStateSchema,
    session_ref: z.string().nullable()
});

export const hookModeSchema = z.union([z.literal("async"), z.literal("pane")]);

export const hookWorktreeSchema = z.object({
    id: z.string(),
    path: z.string(),
    repo_id: z.string(),
    repo_path: z.string(),
    branch: z.string().nullable(),
    name: z.string(),
    tags: z.array(z.string())
});

export const hookPaneSchema = z.object({
    id: z.string(),
    tab_id: z.string(),
    cwd: z.string()
});

export const insightCountSchema = z.object({
    name: z.string(),
    count: z.number(),
    last_ms: z.number(),
    by_source: z.record(z.string(), z.number())
});

export const insightEventSchema = z.object({
    at_ms: z.number(),
    name: z.string(),
    source: z.string(),
    props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
});

export const insightsReportSchema = z.object({
    since_ms: z.number(),
    first_ms: z.number().nullable(),
    counts: z.array(insightCountSchema),
    unused: z.array(z.string())
});

export const insightsTableSchema = z.object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.unknown())),
    truncated: z.boolean()
});

export const integrationLevelSchema = z.union([z.literal("full"), z.literal("partial"), z.literal("process_only"), z.literal("unavailable")]);

export const integrationStatusSchema = z.object({
    kind: agentKindSchema,
    level: integrationLevelSchema,
    binary: z.string().nullable(),
    lifecycle: z.boolean(),
    resume: z.boolean(),
    reason: z.string().nullable()
});

export const integrationsSchema = z.object({
    claude_hooks: z.boolean(),
    codex_hooks: z.boolean(),
    pi_extension: z.boolean(),
    opencode_plugin: z.boolean().optional()
});

export const splitDirectionSchema = z.union([z.literal("horizontal"), z.literal("vertical")]);

export const layoutNodeSchema: z.ZodSchema<LayoutNode> = z.lazy(() => z.union([z.object({
        "type": z.literal("leaf"),
        pane_id: z.string()
    }), z.object({
        "type": z.literal("split"),
        id: z.string(),
        direction: splitDirectionSchema,
        ratio: z.number(),
        first: layoutNodeSchema,
        second: layoutNodeSchema
    })]));

export const linearStateSchema = z.object({
    name: z.string(),
    kind: z.string(),
    color: z.string()
});

export const linearIssueSchema = z.object({
    identifier: z.string(),
    title: z.string(),
    url: z.string(),
    state: linearStateSchema,
    assignee: z.string().nullable(),
    priority: z.string(),
    updated_at_ms: z.number()
});

export const linearLinkSchema = z.object({
    worktree_id: z.string(),
    issue: linearIssueSchema,
    touched_ms: z.number(),
    current: z.boolean(),
    why: z.string()
});

export const linearViewerSchema = z.object({
    name: z.string()
});

export const lookSchema = z.union([z.literal("slab"), z.literal("herdr")]);

export const machineStateSchema = z.union([z.literal("connecting"), z.literal("connected"), z.literal("needs_login"), z.literal("needs_update"), z.literal("unreachable")]);

export const mainSyncSchema = z.union([z.object({
        "kind": z.literal("up_to_date")
    }), z.object({
        "kind": z.literal("forwarded"),
        commits: z.number()
    }), z.object({
        "kind": z.literal("skipped"),
        reason: z.string()
    }), z.object({
        "kind": z.literal("failed"),
        message: z.string()
    })]);

export const metadataPatchSchema = z.object({
    display_name: z.string().optional().nullable(),
    tags: z.array(z.string()).optional(),
    icon: z.string().optional().nullable()
});

export const ownershipSchema = z.union([z.literal("owned"), z.literal("observed"), z.literal("unknown")]);

export const paneOriginSchema = z.union([z.literal("live"), z.literal("restored"), z.literal("resumed")]);

export const paneSourceSchema = z.object({
    kind: z.string(),
    id: z.string(),
    label: z.string()
});

export const paneKindSchema = z.union([z.literal("terminal"), z.literal("browser"), z.literal("editor")]);

export const paneCreateSchema = z.object({
    worktree_id: z.string().nullable(),
    tab_id: z.string().nullable(),
    cwd: z.string().nullable(),
    command: z.array(z.string()).nullable(),
    title: z.string().nullable()
});

export const paneSchema = z.object({
    id: z.string(),
    tab_id: z.string(),
    worktree_id: z.string(),
    title: z.string(),
    user_title: z.string().nullable(),
    cwd: z.string(),
    cols: z.number(),
    rows: z.number(),
    pid: z.number().nullable(),
    live: z.boolean(),
    origin: paneOriginSchema,
    exit_code: z.number().nullable(),
    agent: agentPresenceSchema.nullable(),
    created_at_ms: z.number(),
    source: paneSourceSchema.nullable(),
    process_cmd: z.string().nullable(),
    kind: paneKindSchema,
    editor: editorTargetSchema.nullable(),
    hook_exit_code: z.number().nullable(),
    keep_awake: z.boolean()
});

export const tabSchema = z.object({
    id: z.string(),
    worktree_id: z.string(),
    title: z.string(),
    position: z.number(),
    layout: layoutNodeSchema,
    active_pane_id: z.string().nullable(),
    is_active: z.boolean(),
    pinned: z.boolean()
});

export const paneSnapshotSchema = z.object({
    cols: z.number(),
    rows: z.number(),
    data_base64: z.string()
});

export const portForwardSchema = z.object({
    machine: z.string(),
    worktree_id: z.string(),
    remote_port: z.number(),
    local_port: z.number().nullable(),
    state: forwardStateSchema,
    via: forwardViaSchema.nullable(),
    problem: z.string().nullable(),
    url: z.string().nullable()
});

export const portForwardedSchema = z.object({
    url: z.string(),
    local_port: z.number()
});

export const prStatusResultSchema = z.object({
    available: z.boolean(),
    reason: z.string().nullable(),
    pr: pullRequestSchema.nullable(),
    prs: z.array(pullRequestSchema)
});

export const processInfoSchema = z.object({
    pid: z.number(),
    ppid: z.number().nullable(),
    name: z.string(),
    cmd: z.string(),
    cwd: z.string().nullable(),
    cpu_percent: z.number(),
    rss_bytes: z.number(),
    start_time_s: z.number(),
    worktree_id: z.string().nullable(),
    pane_id: z.string().nullable(),
    ownership: ownershipSchema,
    depth: z.number()
});

export const reviewDecisionSchema = z.union([z.literal("approved"), z.literal("changes_requested"), z.literal("review_required")]);

export const reviewOpenedSchema = z.object({
    worktree_id: z.string(),
    created: z.boolean()
});

export const reviewWhySchema = z.union([z.literal("requested"), z.literal("new_commits"), z.literal("team_requested"), z.literal("approved"), z.literal("reviewed"), z.literal("other"), z.literal("mine"), z.literal("merged")]);

export const rpcErrorSchema = z.object({
    code: errorCodeSchema,
    message: z.string()
});

export const runtimeActivitySchema = z.literal("endpoint_discovered");

export const runtimeProtocolSchema = z.union([z.literal("http"), z.literal("https"), z.literal("tcp")]);

export const scannedSessionSchema = z.object({
    kind: agentKindSchema,
    session_id: z.string(),
    folder: z.string(),
    folder_exists: z.boolean(),
    title: z.string().nullable(),
    branch: z.string().nullable(),
    updated_at_ms: z.number(),
    turns: z.number(),
    worktree_id: z.string().nullable()
});

export const searchTargetSchema = z.union([z.object({
        "kind": z.literal("file"),
        worktree_id: z.string(),
        path: z.string(),
        line: z.number().nullable()
    }), z.object({
        "kind": z.literal("pane"),
        pane_id: z.string()
    }), z.object({
        "kind": z.literal("session"),
        agent: agentKindSchema,
        session_id: z.string(),
        worktree_id: z.string(),
        pane_id: z.string().nullable()
    }), z.object({
        "kind": z.literal("activity"),
        worktree_id: z.string().nullable(),
        pane_id: z.string().nullable()
    })]);

export const runtimeEndpointSchema = z.object({
    id: z.string(),
    worktree_id: z.string(),
    pane_id: z.string().nullable(),
    action_id: z.string().nullable(),
    pid: z.number(),
    process: z.string(),
    protocol: runtimeProtocolSchema,
    status: z.number().nullable(),
    probing: z.boolean(),
    host: z.string(),
    port: z.number(),
    all_interfaces: z.boolean().optional(),
    label: z.string().nullable(),
    discovered_at_ms: z.number(),
    source: paneSourceSchema.nullable()
});

export const linearStatusSchema = z.object({
    available: z.boolean(),
    reason: z.string().nullable(),
    links: z.array(linearLinkSchema),
    fetched_at_ms: z.number()
});

export const statusSchema = z.object({
    protocol: z.number(),
    version: z.string(),
    daemon_pid: z.number(),
    session_id: z.string(),
    started_at_ms: z.number(),
    socket_path: z.string(),
    data_dir: z.string(),
    repos: z.number(),
    worktrees: z.number(),
    panes: z.number(),
    live_panes: z.number(),
    agents: z.number(),
    clients: z.number(),
    integrations: integrationsSchema,
    home: z.string().optional()
});

export const machineSchema = z.object({
    name: z.string(),
    target: z.string(),
    state: machineStateSchema,
    problem: z.string().nullable(),
    host_name: z.string().nullable(),
    version: z.string().nullable(),
    rtt_ms: z.number().optional()
});

export const spawnResultSchema = z.object({
    pane: paneSchema,
    tab: tabSchema,
    agent: agentPresenceSchema.nullable()
});

export const spaceKindSchema = z.union([z.literal("worktree"), z.literal("loose")]);

export const themeConfigSchema = z.object({
    name: z.string(),
    light: z.string(),
    dark: z.string(),
    colors: z.any(),
    look: lookSchema.nullable()
});

export const townSchema = z.object({
    slug: z.string(),
    name: z.string(),
    ja: z.string(),
    pref: z.string(),
    kind: z.string(),
    population: z.number().nullable(),
    lat: z.number(),
    lon: z.number(),
    wiki: z.string(),
    rarity: z.string()
});

export const townWorktreeStatusSchema = z.union([z.literal("active"), z.literal("archived"), z.literal("missing"), z.literal("gone")]);

export const townPrSchema = z.object({
    number: z.number(),
    url: z.string(),
    state: z.string()
});

export const usageBucketSchema = z.object({
    label: z.string(),
    fraction_used: z.number().nullable(),
    resets_at_ms: z.number().nullable(),
    detail: z.string().nullable(),
    scope: z.string().optional()
});

export const usageSnapshotSchema = z.object({
    provider: agentKindSchema,
    available: z.boolean(),
    reason: z.string().nullable(),
    buckets: z.array(usageBucketSchema),
    fetched_at_ms: z.number()
});

export const worktreeSchema = z.object({
    id: z.string(),
    repo_id: z.string(),
    kind: spaceKindSchema,
    path: z.string(),
    name: z.string(),
    branch: z.string().nullable(),
    head: z.string(),
    detached: z.boolean(),
    is_main: z.boolean(),
    exists: z.boolean(),
    git: gitSummarySchema.nullable(),
    metadata: worktreeMetadataSchema,
    last_active_ms: z.number().nullable(),
    first_seen_ms: z.number().nullable(),
    archived_at_ms: z.number().nullable(),
    archiving: z.boolean(),
    tab_count: z.number(),
    pane_count: z.number()
});

export const worktreeCreateSchema = z.object({
    repo_id: z.string(),
    branch: z.string(),
    new_branch: z.boolean(),
    start_ref: z.string().nullable(),
    path: z.string().nullable(),
    name_hint: z.string().nullable(),
    metadata: metadataPatchSchema.optional()
});

export const worktreeOpenedSchema = z.object({
    worktree: worktreeSchema,
    tabs: z.array(tabSchema)
});

export const actionRunResultSchema = z.object({
    action: actionDefSchema,
    pane: paneSchema.nullable(),
    reused: z.boolean()
});

export const changedFileSchema = z.object({
    path: z.string(),
    change: fileChangeSchema,
    insertions: z.number(),
    deletions: z.number()
});

export const hookDefSchema = z.object({
    event: z.string(),
    command: z.string(),
    tag: z.string().nullable(),
    mode: hookModeSchema,
    timeout_s: z.number()
});

export const configIssueSchema = z.object({
    level: issueLevelSchema,
    key: z.string(),
    message: z.string()
});

export const configSchema = z.object({
    shell: z.string(),
    editor_command: z.array(z.string()),
    worktree_parent_dir: z.string().nullable(),
    branch_prefix: z.string(),
    resource_warning_bytes: z.number(),
    scrollback_lines: z.number(),
    vt_engine: z.string(),
    font_family: z.string(),
    font_size: z.number(),
    theme: themeConfigSchema,
    max_panes_per_tab: z.number(),
    keybindings: z.any(),
    agents: z.any(),
    hooks: z.array(hookDefSchema),
    notifications: notificationSettingsSchema,
    sleep_after_minutes: z.number(),
    predictive_echo: predictiveEchoSchema
});

export const searchHitSchema = z.object({
    key: z.string(),
    label: z.string(),
    snippet: z.string().nullable(),
    worktree_id: z.string().nullable(),
    at_ms: z.number().nullable(),
    target: searchTargetSchema
});

export const hookEventSchema = z.object({
    event: z.string(),
    at_ms: z.number(),
    worktree: hookWorktreeSchema.nullable(),
    previous_tags: z.array(z.string()).optional(),
    pane: hookPaneSchema.nullable(),
    agent: hookAgentSchema.nullable(),
    attention: attentionItemSchema.nullable()
});

export const paneResultSchema = z.object({
    pane: paneSchema,
    tab: tabSchema
});

export const reviewPrSchema = z.object({
    repo_id: z.string(),
    number: z.number(),
    title: z.string(),
    url: z.string(),
    author: z.string(),
    draft: z.boolean(),
    why: reviewWhySchema,
    cross_repo: z.boolean(),
    branch: z.string(),
    head_oid: z.string(),
    review_decision: reviewDecisionSchema.nullable(),
    checks: checkStateSchema.nullable(),
    additions: z.number(),
    deletions: z.number(),
    activity_ms: z.number(),
    tickets: z.array(z.string()),
    approvals: z.number(),
    comments: z.number(),
    conflicts: z.boolean(),
    created_ms: z.number(),
    merged_ms: z.number().nullable()
});

export const snapshotSchema = z.object({
    usage: z.array(usageSnapshotSchema),
    actions: z.array(actionSetSchema),
    endpoints: z.array(runtimeEndpointSchema),
    linear: linearStatusSchema,
    status: statusSchema,
    config: configSchema,
    repos: z.array(repoSchema),
    worktrees: z.array(worktreeSchema),
    tabs: z.array(tabSchema),
    panes: z.array(paneSchema),
    agents: z.array(agentPresenceSchema),
    attention: z.array(attentionItemSchema),
    resources: z.array(worktreeResourcesSchema),
    machines: z.array(machineSchema).optional(),
    forwards: z.array(portForwardSchema).optional(),
    ui_state: z.unknown()
});

export const spaceImportedSchema = z.object({
    worktree: worktreeSchema,
    created: z.boolean(),
    spawn: spawnResultSchema
});

export const townHistorySchema = z.object({
    unlock: townUnlockSchema,
    repo_name: z.string().nullable(),
    worktree_name: z.string().nullable(),
    branch: z.string().nullable(),
    status: townWorktreeStatusSchema,
    final_commit: z.string().nullable(),
    archived_at_ms: z.number().nullable(),
    pr: townPrSchema.nullable()
});

export const reviewListSchema = z.object({
    available: z.boolean(),
    reason: z.string().nullable(),
    prs: z.array(reviewPrSchema),
    fetched_at_ms: z.number()
});

export const eventSchema = z.union([z.object({
        "event": z.literal("endpoints_changed"),
        "data": z.object({
            worktree_id: z.string(),
            endpoints: z.array(runtimeEndpointSchema)
        })
    }), z.object({
        "event": z.literal("activity_added"),
        "data": z.object({
            event: activityEventSchema
        })
    }), z.object({
        "event": z.literal("attention_resolved"),
        "data": z.object({
            id: z.string()
        })
    }), z.object({
        "event": z.literal("usage_changed"),
        "data": z.object({
            snapshots: z.array(usageSnapshotSchema)
        })
    }), z.object({
        "event": z.literal("linear_changed"),
        "data": z.object({
            status: linearStatusSchema
        })
    }), z.object({
        "event": z.literal("repos_changed"),
        "data": z.object({
            repos: z.array(repoSchema)
        })
    }), z.object({
        "event": z.literal("worktrees_changed"),
        "data": z.object({
            worktrees: z.array(worktreeSchema)
        })
    }), z.object({
        "event": z.literal("metadata_changed"),
        "data": z.object({
            worktree_id: z.string(),
            metadata: worktreeMetadataSchema
        })
    }), z.object({
        "event": z.literal("worktree_archiving"),
        "data": z.object({
            worktree_id: z.string()
        })
    }), z.object({
        "event": z.literal("worktree_naming"),
        "data": z.object({
            worktree_id: z.string(),
            naming: z.boolean()
        })
    }), z.object({
        "event": z.literal("tabs_changed"),
        "data": z.object({
            worktree_id: z.string(),
            tabs: z.array(tabSchema)
        })
    }), z.object({
        "event": z.literal("pane_output"),
        "data": z.object({
            pane_id: z.string(),
            data_base64: z.string(),
            offset: z.number().optional()
        })
    }), z.object({
        "event": z.literal("pane_changed"),
        "data": z.object({
            pane: paneSchema
        })
    }), z.object({
        "event": z.literal("pane_exited"),
        "data": z.object({
            pane_id: z.string(),
            exit_code: z.number().nullable()
        })
    }), z.object({
        "event": z.literal("agent_changed"),
        "data": z.object({
            agent: agentPresenceSchema
        })
    }), z.object({
        "event": z.literal("agent_removed"),
        "data": z.object({
            pane_id: z.string()
        })
    }), z.object({
        "event": z.literal("attention_added"),
        "data": z.object({
            item: attentionItemSchema
        })
    }), z.object({
        "event": z.literal("attention_viewed"),
        "data": z.object({
            id: z.string()
        })
    }), z.object({
        "event": z.literal("attention_cleared")
    }), z.object({
        "event": z.literal("resources"),
        "data": z.object({
            worktrees: z.array(worktreeResourcesSchema)
        })
    }), z.object({
        "event": z.literal("focus_request"),
        "data": z.object({
            worktree_id: z.string(),
            tab_id: z.string(),
            pane_id: z.string()
        })
    }), z.object({
        "event": z.literal("zoom_request"),
        "data": z.object({
            tab_id: z.string(),
            pane_id: z.string().nullable()
        })
    }), z.object({
        "event": z.literal("notice"),
        "data": z.object({
            level: noticeLevelSchema,
            message: z.string()
        })
    }), z.object({
        "event": z.literal("peer_message"),
        "data": z.object({
            to: z.string(),
            text: z.string(),
            from: messageFromSchema.nullable()
        })
    }), z.object({
        "event": z.literal("town_unlocked"),
        "data": z.object({
            unlock: townUnlockSchema
        })
    }), z.object({
        "event": z.literal("pr_changed"),
        "data": z.object({
            worktree_id: z.string(),
            pr: pullRequestSchema.nullable(),
            prs: z.array(pullRequestSchema)
        })
    }), z.object({
        "event": z.literal("reviews_changed"),
        "data": z.object({
            reviews: reviewListSchema
        })
    }), z.object({
        "event": z.literal("hook_ran"),
        "data": z.object({
            run: hookRunSchema
        })
    }), z.object({
        "event": z.literal("actions_changed"),
        "data": z.object({
            set: actionSetSchema
        })
    }), z.object({
        "event": z.literal("config_changed"),
        "data": z.object({
            config: configSchema
        })
    }), z.object({
        "event": z.literal("themes_changed"),
        "data": z.object({
            themes: z.array(themeFileSchema)
        })
    }), z.object({
        "event": z.literal("diagnostic"),
        "data": z.object({
            diagnostic: diagnosticSchema
        })
    }), z.object({
        "event": z.literal("system_stats"),
        "data": z.object({
            stats: systemStatsSchema
        })
    }), z.object({
        "event": z.literal("file_changed"),
        "data": z.object({
            worktree_id: z.string(),
            path: z.string()
        })
    }), z.object({
        "event": z.literal("machines_changed"),
        "data": z.object({
            machines: z.array(machineSchema)
        })
    }), z.object({
        "event": z.literal("ports_changed"),
        "data": z.object({
            forwards: z.array(portForwardSchema)
        })
    }), z.object({
        "event": z.literal("search_results"),
        "data": z.object({
            query_id: z.number(),
            source: searchSourceSchema,
            hits: z.array(searchHitSchema),
            total: z.number(),
            done: z.boolean(),
            machine: z.string().nullable()
        })
    })]);
