import { normalizeWorkspaceFileLocation, workspaceFileLocationsEqual } from "@/workspace/file-open";
import type { WorkspaceDraftTabSetup, WorkspaceTabTarget } from "@/workspace-tabs/model";

export function normalizeWorkspaceTabTarget(
  value: WorkspaceTabTarget | null | undefined,
): WorkspaceTabTarget | null {
  if (!value || typeof value !== "object" || typeof value.kind !== "string") {
    return null;
  }
  if (value.kind === "draft") {
    const draftId = trimNonEmpty(value.draftId);
    if (!draftId) {
      return null;
    }
    const setup = normalizeWorkspaceDraftTabSetup(value.setup);
    return setup ? { kind: "draft", draftId, setup } : { kind: "draft", draftId };
  }
  if (value.kind === "new_tab") {
    return { kind: "new_tab" };
  }
  if (value.kind === "agent") {
    const agentId = trimNonEmpty(value.agentId);
    return agentId ? { kind: "agent", agentId } : null;
  }
  if (value.kind === "provider_subagent") {
    const parentAgentId = trimNonEmpty(value.parentAgentId);
    const subagentId = trimNonEmpty(value.subagentId);
    return parentAgentId && subagentId
      ? { kind: "provider_subagent", parentAgentId, subagentId }
      : null;
  }
  if (value.kind === "file") {
    return normalizeFileTabTarget(value);
  }
  if (value.kind === "working_diff") {
    return normalizeWorkingDiffTabTarget(value);
  }
  if (value.kind === "plugin") {
    return normalizePluginTabTarget(value);
  }
  if (value.kind === "note") {
    return normalizeNoteTarget(value);
  }
  if (value.kind === "note_draft") {
    return normalizeNoteDraftTarget(value);
  }
  return normalizeSimpleWorkspaceTabTarget(value);
}

function normalizeSimpleWorkspaceTabTarget(value: WorkspaceTabTarget): WorkspaceTabTarget | null {
  switch (value.kind) {
    case "agent": {
      const agentId = trimNonEmpty(value.agentId);
      return agentId ? { kind: "agent", agentId } : null;
    }
    case "terminal": {
      const terminalId = trimNonEmpty(value.terminalId);
      return terminalId ? { kind: "terminal", terminalId } : null;
    }
    case "browser": {
      const browserId = trimNonEmpty(value.browserId);
      return browserId ? { kind: "browser", browserId } : null;
    }
    case "changes_tree":
    case "files":
    case "pull_request":
    case "artifacts":
    case "notes":
    case "recordings":
      return { kind: value.kind };
    case "artifact": {
      const artifactId = trimNonEmpty(value.artifactId);
      return artifactId ? { kind: "artifact", artifactId } : null;
    }
    case "setup": {
      const workspaceId = trimNonEmpty(value.workspaceId);
      return workspaceId ? { kind: "setup", workspaceId } : null;
    }
    case "commit_diff": {
      const sha = trimNonEmpty(value.sha);
      return sha ? { kind: "commit_diff", sha } : null;
    }
    default:
      return null;
  }
}

function normalizeNoteTarget(
  value: Extract<WorkspaceTabTarget, { kind: "note" }>,
): WorkspaceTabTarget | null {
  const serverId = trimNonEmpty(value.serverId);
  const noteId = trimNonEmpty(value.noteId);
  return serverId && noteId ? { kind: "note", serverId, noteId } : null;
}

function normalizeNoteDraftTarget(
  value: Extract<WorkspaceTabTarget, { kind: "note_draft" }>,
): WorkspaceTabTarget | null {
  const serverId = trimNonEmpty(value.serverId);
  const draftId = trimNonEmpty(value.draftId);
  return serverId && draftId ? { kind: "note_draft", serverId, draftId } : null;
}

export function normalizeWorkspaceDraftTabSetup(
  value: unknown,
): WorkspaceDraftTabSetup | undefined {
  const record = isPlainRecord(value) ? value : null;
  if (!record) {
    return undefined;
  }
  const provider = trimNonEmpty(typeof record.provider === "string" ? record.provider : null);
  const cwd = trimNonEmpty(typeof record.cwd === "string" ? record.cwd : null);
  if (!provider || !cwd) {
    return undefined;
  }
  const systemPrompt = trimOptionalString(
    typeof record.systemPrompt === "string" ? record.systemPrompt : null,
  );
  return {
    provider,
    cwd,
    modeId: trimOptionalString(typeof record.modeId === "string" ? record.modeId : null),
    model: trimOptionalString(typeof record.model === "string" ? record.model : null),
    thinkingOptionId: trimOptionalString(
      typeof record.thinkingOptionId === "string" ? record.thinkingOptionId : null,
    ),
    providerOptions: isPlainRecord(record.providerOptions) ? { ...record.providerOptions } : {},
    ...(systemPrompt ? { systemPrompt } : {}),
  };
}

export function workspaceTabTargetsEqual(
  left: WorkspaceTabTarget,
  right: WorkspaceTabTarget,
): boolean {
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === "draft" && right.kind === "draft") {
    return left.draftId === right.draftId && workspaceDraftTabSetupsEqual(left.setup, right.setup);
  }
  if (left.kind === "agent" && right.kind === "agent") {
    return left.agentId === right.agentId;
  }
  if (left.kind === "provider_subagent" && right.kind === "provider_subagent") {
    return left.parentAgentId === right.parentAgentId && left.subagentId === right.subagentId;
  }
  if (left.kind === "terminal" && right.kind === "terminal") {
    return left.terminalId === right.terminalId;
  }
  if (left.kind === "plugin" && right.kind === "plugin") {
    return pluginTabTargetsEqual(left, right);
  }
  return secondaryWorkspaceTabTargetsEqual(left, right);
}

function pluginTabTargetsEqual(
  left: Extract<WorkspaceTabTarget, { kind: "plugin" }>,
  right: Extract<WorkspaceTabTarget, { kind: "plugin" }>,
): boolean {
  if (
    left.pluginId !== right.pluginId ||
    left.panelId !== right.panelId ||
    left.context !== right.context ||
    left.identityKey !== right.identityKey
  ) {
    return false;
  }
  if (left.context === "agent" && right.context === "agent" && left.agentId !== right.agentId) {
    return false;
  }
  return recordsShallowEqual(left.params ?? {}, right.params ?? {});
}
/** Targets a workspace holds at most one of, so identity is the kind alone. */
const SINGLETON_TARGET_KINDS: ReadonlySet<WorkspaceTabTarget["kind"]> = new Set([
  "files",
  "changes_tree",
  "pull_request",
  "artifacts",
  "notes",
  "recordings",
]);

function secondaryWorkspaceTabTargetsEqual(
  left: WorkspaceTabTarget,
  right: WorkspaceTabTarget,
): boolean {
  if (left.kind === "browser" && right.kind === "browser") {
    return left.browserId === right.browserId;
  }
  if (left.kind === "file" && right.kind === "file") {
    return workspaceFileLocationsEqual(left, right);
  }
  if (left.kind === "working_diff" && right.kind === "working_diff") {
    return left.focusPath === right.focusPath && left.focusRequestId === right.focusRequestId;
  }
  if (SINGLETON_TARGET_KINDS.has(left.kind)) {
    return left.kind === right.kind;
  }
  if (left.kind === "artifact" && right.kind === "artifact") {
    return left.artifactId === right.artifactId;
  }
  if (left.kind === "note" || left.kind === "note_draft") {
    return noteTargetsEqual(left, right);
  }
  if (left.kind === "setup" && right.kind === "setup") {
    return left.workspaceId === right.workspaceId;
  }
  if (left.kind === "commit_diff" && right.kind === "commit_diff") {
    return left.sha === right.sha;
  }
  return false;
}

type NoteTarget = Extract<WorkspaceTabTarget, { kind: "note" | "note_draft" }>;

function noteTargetsEqual(left: NoteTarget, right: WorkspaceTabTarget): boolean {
  if (left.kind === "note") {
    return (
      right.kind === "note" && left.serverId === right.serverId && left.noteId === right.noteId
    );
  }
  return (
    right.kind === "note_draft" &&
    left.serverId === right.serverId &&
    left.draftId === right.draftId
  );
}

function workspaceDraftTabSetupsEqual(
  left: WorkspaceDraftTabSetup | undefined,
  right: WorkspaceDraftTabSetup | undefined,
): boolean {
  if (!left || !right) {
    return left === right;
  }
  return (
    left.provider === right.provider &&
    left.cwd === right.cwd &&
    left.modeId === right.modeId &&
    left.model === right.model &&
    left.thinkingOptionId === right.thinkingOptionId &&
    (left.systemPrompt ?? null) === (right.systemPrompt ?? null) &&
    recordsShallowEqual(left.providerOptions, right.providerOptions)
  );
}

function recordsShallowEqual(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean {
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !Object.is(left[key], right[key])) {
      return false;
    }
  }
  return true;
}

// eslint-disable-next-line complexity
export function buildDeterministicWorkspaceTabId(target: WorkspaceTabTarget): string {
  if (target.kind === "new_tab") {
    throw new Error("New tabs do not have deterministic target identities");
  }
  if (target.kind === "draft") {
    return target.draftId;
  }
  if (target.kind === "agent") {
    return `agent_${target.agentId}`;
  }
  if (target.kind === "provider_subagent") {
    return `provider_subagent_${target.parentAgentId.length}_${target.parentAgentId}_${target.subagentId.length}_${target.subagentId}`;
  }
  if (target.kind === "terminal") {
    return `terminal_${target.terminalId}`;
  }
  if (target.kind === "browser") {
    return `browser_${target.browserId}`;
  }
  if (target.kind === "setup") {
    return `setup_${target.workspaceId}`;
  }
  if (target.kind === "commit_diff") {
    return `commit_diff_${target.sha}`;
  }
  if (target.kind === "working_diff") {
    return "working_diff";
  }
  if (
    target.kind === "changes_tree" ||
    target.kind === "files" ||
    target.kind === "pull_request" ||
    target.kind === "artifacts" ||
    target.kind === "recordings" ||
    target.kind === "notes"
  ) {
    return target.kind;
  }
  if (target.kind === "artifact") {
    return `artifact_${target.artifactId}`;
  }
  if (target.kind === "note") {
    return `note_${target.serverId.length}_${target.serverId}_${target.noteId.length}_${target.noteId}`;
  }
  if (target.kind === "note_draft") {
    return `note_draft_${target.serverId.length}_${target.serverId}_${target.draftId.length}_${target.draftId}`;
  }
  if (target.kind === "plugin") {
    const identity = `${target.pluginId.length}_${target.pluginId}_${target.panelId.length}_${target.panelId}`;
    if (target.identityKey !== undefined) {
      return `plugin_key_${target.context}_${identity}_${target.identityKey.length}_${target.identityKey}`;
    }
    return target.context === "workspace"
      ? `plugin_workspace_${identity}`
      : `plugin_agent_${identity}_${target.agentId.length}_${target.agentId}`;
  }
  return `file_${target.path}`;
}

function normalizePluginTargetParams(
  value: unknown,
  omitAgentId: boolean,
): Record<string, string | number> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const cleaned: Record<string, string | number> = {};
  let hasKeys = false;
  for (const [key, entry] of Object.entries(value)) {
    if (omitAgentId && key === "agentId") continue;
    if (typeof entry === "string" || (typeof entry === "number" && Number.isFinite(entry))) {
      cleaned[key] = entry;
      hasKeys = true;
    }
  }
  return hasKeys ? cleaned : undefined;
}

function normalizePluginTabTarget(
  value: Extract<WorkspaceTabTarget, { kind: "plugin" }>,
): WorkspaceTabTarget | null {
  const pluginId = trimNonEmpty(value.pluginId);
  const panelId = trimNonEmpty(value.panelId);
  if (!pluginId || !panelId) return null;
  const identityKey = typeof value.identityKey === "string" ? value.identityKey : undefined;
  if (value.context === "workspace") {
    const params = normalizePluginTargetParams(value.params, false);
    return {
      kind: "plugin",
      pluginId,
      panelId,
      context: "workspace",
      ...(params ? { params } : {}),
      ...(identityKey !== undefined ? { identityKey } : {}),
    };
  }
  const agentId = trimNonEmpty(value.agentId);
  if (!agentId) return null;
  const params = normalizePluginTargetParams(value.params, true);
  return {
    kind: "plugin",
    pluginId,
    panelId,
    context: "agent",
    agentId,
    ...(params ? { params } : {}),
    ...(identityKey !== undefined ? { identityKey } : {}),
  };
}

function trimNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeFileTabTarget(
  value: Extract<WorkspaceTabTarget, { kind: "file" }>,
): WorkspaceTabTarget | null {
  const location = normalizeWorkspaceFileLocation(value);
  return location ? { kind: "file", ...location } : null;
}

function normalizeWorkingDiffTabTarget(
  value: Extract<WorkspaceTabTarget, { kind: "working_diff" }>,
): WorkspaceTabTarget | null {
  const focusPath = trimNonEmpty(value.focusPath)?.replace(/\\/g, "/") ?? null;
  const focusRequestId = normalizePositiveInteger(value.focusRequestId);
  return {
    kind: "working_diff" as const,
    ...(focusPath ? { focusPath } : {}),
    ...(focusRequestId ? { focusRequestId } : {}),
  };
}

function normalizePositiveInteger(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

function trimOptionalString(value: string | null | undefined): string | null {
  return value == null ? null : trimNonEmpty(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
