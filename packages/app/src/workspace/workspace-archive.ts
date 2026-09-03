import { queryClient } from "@/data/query-client";
import { agentHistoryQueryKey, allAgentHistoryQueryRootKey } from "@/hooks/agent-history-query-key";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import {
  getWorkspaceArchiveUndoArchivedAgentIds,
  isWorkspaceArchiveIntentCurrent,
  markWorkspaceArchivePending,
  markWorkspaceArchiveUndoPending,
  settleWorkspaceArchiveIntent,
  type WorkspaceArchiveIntent,
} from "@/contexts/session-workspace-upserts";
import { useSessionStore, type WorkspaceDescriptor } from "@/stores/session-store";
import {
  normalizeWorkspaceOpaqueId,
  resolveWorkspaceMapKeyByIdentity,
} from "@/utils/workspace-identity";
import { i18n } from "@/i18n/i18next";
import type { WorktreeRemovalRefusal } from "@getpaseo/protocol/messages";

export interface WorkspaceArchiveTarget {
  serverId: string;
  workspaceId: string;
}

export interface WorkspaceArchiveConfirmContext {
  /** Call before opening a confirmation dialog so waiting-on-host spinners stop. */
  onAwaitingConfirmation: () => void;
}

/** Delay before showing the archiving spinner so fast local checks finish without flashing. */
export const ARCHIVE_PENDING_INDICATOR_DELAY_MS = 150;

interface PendingArchiveAttempt {
  phase: "checking" | "awaiting-confirmation";
  showIndicator: boolean;
  indicatorTimer: ReturnType<typeof setTimeout> | null;
}

const pendingArchiveAttempts = new Map<string, PendingArchiveAttempt>();
const archiveAttemptListeners = new Set<() => void>();

function archiveAttemptKey(workspace: WorkspaceArchiveTarget): string {
  return JSON.stringify([workspace.serverId, workspace.workspaceId]);
}

function notifyArchiveAttemptListeners(): void {
  for (const listener of archiveAttemptListeners) listener();
}

/**
 * True from the press until the archive starts or you cancel it, including while any
 * confirmation dialog is open, so duplicate archive triggers stay locked out.
 */
export function isWorkspaceArchiveAttemptPending(workspace: WorkspaceArchiveTarget): boolean {
  return pendingArchiveAttempts.has(archiveAttemptKey(workspace));
}

/**
 * True only while waiting on the host's pre-archive check for longer than
 * `ARCHIVE_PENDING_INDICATOR_DELAY_MS`. Clears as soon as a confirmation dialog opens or the
 * attempt settles.
 */
export function isWorkspaceArchiveIndicatorVisible(workspace: WorkspaceArchiveTarget): boolean {
  return pendingArchiveAttempts.get(archiveAttemptKey(workspace))?.showIndicator === true;
}

/** Calls `listener` whenever any workspace's archive attempt starts, updates, or settles. */
export function subscribeWorkspaceArchiveAttempts(listener: () => void): () => void {
  archiveAttemptListeners.add(listener);
  return () => {
    archiveAttemptListeners.delete(listener);
  };
}

/** Checks and starts one archive at a time for a workspace. */
export async function runWorkspaceArchiveAttempt(input: {
  workspace: WorkspaceArchiveTarget;
  confirm?: (context: WorkspaceArchiveConfirmContext) => Promise<{ force: boolean } | null>;
  archive: (options?: { force: boolean }) => Promise<void>;
}): Promise<void> {
  const key = archiveAttemptKey(input.workspace);
  if (pendingArchiveAttempts.has(key)) return;

  const entry: PendingArchiveAttempt = {
    phase: "checking",
    showIndicator: false,
    indicatorTimer: null,
  };
  if (input.confirm) {
    entry.indicatorTimer = setTimeout(() => {
      if (pendingArchiveAttempts.get(key) !== entry || entry.phase !== "checking") return;
      entry.indicatorTimer = null;
      entry.showIndicator = true;
      notifyArchiveAttemptListeners();
    }, ARCHIVE_PENDING_INDICATOR_DELAY_MS);
  }
  pendingArchiveAttempts.set(key, entry);
  notifyArchiveAttemptListeners();
  try {
    const confirmed = input.confirm
      ? await input.confirm({
          onAwaitingConfirmation: () => {
            if (pendingArchiveAttempts.get(key) !== entry || entry.phase !== "checking") return;
            if (entry.indicatorTimer !== null) {
              clearTimeout(entry.indicatorTimer);
              entry.indicatorTimer = null;
            }
            entry.phase = "awaiting-confirmation";
            entry.showIndicator = false;
            notifyArchiveAttemptListeners();
          },
        })
      : undefined;
    if (confirmed === null) return;
    if (!isWorkspaceListed(input.workspace)) return;
    // Archive hides the row synchronously. Undo can restore it and start a new
    // archive while the previous daemon request is still settling.
    return input.archive(confirmed);
  } finally {
    if (entry.indicatorTimer !== null) {
      clearTimeout(entry.indicatorTimer);
      entry.indicatorTimer = null;
    }
    pendingArchiveAttempts.delete(key);
    notifyArchiveAttemptListeners();
  }
}

export interface WorkspaceArchiveClient {
  archiveWorkspace: (
    workspaceId: string,
    options?: string | { requestId?: string; force?: boolean; removeWorktreeDirectory?: boolean },
  ) => Promise<ArchiveWorkspaceResponse>;
}

interface WorkspaceArchiveUndoClient {
  undoWorkspaceArchive: (workspaceId: string) => Promise<void>;
}

/** `canceled`: an undo stopped the archive on the host before it finished. */
export type WorkspaceArchiveOutcome = "archived" | "canceled";

export interface OptimisticWorkspaceArchive {
  /** The row as it was before the archive hid it, for undo to put back. */
  hidden: WorkspaceDescriptor | null;
  /** Active agents in this workspace at archive time, so undo only marks them as unarchiving. */
  archivedAgentIds: ReadonlySet<string>;
  done: Promise<WorkspaceArchiveOutcome>;
  response: Promise<ArchiveWorkspaceResponse>;
}

/** What the daemon did; worktree fields are absent on older daemons. */
export interface ArchiveWorkspaceResponse {
  error: string | null;
  canceled?: boolean;
  worktreeDirectoryRemoved?: boolean | null;
  worktreeRemovalRefusal?: WorktreeRemovalRefusal | null;
}

interface OptimisticWorkspaceArchiveSnapshot {
  workspace: WorkspaceDescriptor | null;
  archivedAgentIds: ReadonlySet<string>;
  intent: WorkspaceArchiveIntent;
}

export interface WorkspaceArchiveFailure {
  serverId: string;
  workspaceId: string;
  error: unknown;
}

function isWorkspaceArchiveFailure(error: unknown): error is WorkspaceArchiveFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    "serverId" in error &&
    typeof error.serverId === "string" &&
    "workspaceId" in error &&
    typeof error.workspaceId === "string" &&
    "error" in error
  );
}

function findListedWorkspace(workspace: WorkspaceArchiveTarget): WorkspaceDescriptor | null {
  const workspaces = useSessionStore.getState().sessions[workspace.serverId]?.workspaces;
  const workspaceKey = resolveWorkspaceMapKeyByIdentity({
    workspaces,
    workspaceId: workspace.workspaceId,
  });
  return workspaceKey ? (workspaces?.get(workspaceKey) ?? null) : null;
}

/** True when the workspace is in this client's list, for example after another client restored it. */
export function isWorkspaceListed(workspace: WorkspaceArchiveTarget): boolean {
  return findListedWorkspace(workspace) !== null;
}

function listActiveWorkspaceAgentIds(workspace: WorkspaceArchiveTarget): Set<string> {
  const agents = useSessionStore.getState().sessions[workspace.serverId]?.agents;
  const activeAgentIds = new Set<string>();
  const targetWorkspaceId = normalizeWorkspaceOpaqueId(workspace.workspaceId);
  if (!agents || !targetWorkspaceId) return activeAgentIds;
  for (const agent of agents.values()) {
    if (normalizeWorkspaceOpaqueId(agent.workspaceId) === targetWorkspaceId && !agent.archivedAt) {
      activeAgentIds.add(agent.id);
    }
  }
  return activeAgentIds;
}

function hideWorkspaceOptimistically(
  workspace: WorkspaceArchiveTarget,
): OptimisticWorkspaceArchiveSnapshot {
  const snapshot = findListedWorkspace(workspace);
  const archivedAgentIds = listActiveWorkspaceAgentIds(workspace);
  const pendingUndoArchivedAgentIds = getWorkspaceArchiveUndoArchivedAgentIds(workspace);
  if (pendingUndoArchivedAgentIds) {
    for (const agentId of pendingUndoArchivedAgentIds) {
      archivedAgentIds.add(agentId);
    }
  }
  const intent = markWorkspaceArchivePending({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
  });
  getHostRuntimeStore().removeWorkspaceSnapshot(workspace.serverId, workspace.workspaceId);
  return { workspace: snapshot, archivedAgentIds, intent };
}

/**
 * Puts back a row whose archive did not happen. Skipped when a newer request on this client
 * (an undo, or another archive) owns the row by now.
 */
function restoreOptimisticallyHiddenWorkspace(input: {
  serverId: string;
  snapshot: OptimisticWorkspaceArchiveSnapshot;
}): void {
  if (!isWorkspaceArchiveIntentCurrent(input.snapshot.intent)) return;
  settleWorkspaceArchiveIntent(input.snapshot.intent);
  if (input.snapshot.workspace) {
    getHostRuntimeStore().acceptWorkspaceSnapshots(input.serverId, [input.snapshot.workspace]);
  }
}

/** History fetched before the archive still lists the workspace's agents as active. */
function invalidateAgentHistory(serverId: string): void {
  void queryClient.invalidateQueries({ queryKey: agentHistoryQueryKey(serverId) });
  void queryClient.invalidateQueries({ queryKey: allAgentHistoryQueryRootKey() });
}

async function archiveWorkspaceOrThrow(input: {
  client: WorkspaceArchiveClient;
  workspaceId: string;
  force?: boolean;
  removeWorktreeDirectory?: boolean;
}): Promise<ArchiveWorkspaceResponse> {
  const payload = await input.client.archiveWorkspace(input.workspaceId, {
    ...(input.force === true ? { force: true } : {}),
    ...(input.removeWorktreeDirectory === true ? { removeWorktreeDirectory: true } : {}),
  });
  if (payload.error) {
    if (payload.canceled) return payload;
    throw new Error(payload.error);
  }
  return payload;
}

/**
 * Hides the row now and archives it on the host. A failed archive puts the row back, and so
 * does a canceled one: an undo from another client stopped it, so the workspace stays.
 */
export function beginOptimisticWorkspaceArchive(input: {
  client: WorkspaceArchiveClient;
  workspace: WorkspaceArchiveTarget;
  force?: boolean;
  removeWorktreeDirectory?: boolean;
}): OptimisticWorkspaceArchive {
  const snapshot = hideWorkspaceOptimistically(input.workspace);
  const response = (async () => {
    try {
      const result = await archiveWorkspaceOrThrow({
        client: input.client,
        workspaceId: input.workspace.workspaceId,
        force: input.force,
        ...(input.removeWorktreeDirectory === true ? { removeWorktreeDirectory: true } : {}),
      });
      if (result.canceled) {
        restoreOptimisticallyHiddenWorkspace({ serverId: input.workspace.serverId, snapshot });
      } else {
        invalidateAgentHistory(input.workspace.serverId);
      }
      return result;
    } catch (error) {
      restoreOptimisticallyHiddenWorkspace({ serverId: input.workspace.serverId, snapshot });
      throw error;
    }
  })();
  const done = response.then((result) => (result.canceled ? "canceled" : "archived"));
  // Direct archive callers observe `response`; an undo window is the only consumer of `done`.
  // Handle an unused rejection while leaving `done` rejected for callers that await it.
  void done.catch(() => {});
  return {
    hidden: snapshot.workspace,
    archivedAgentIds: snapshot.archivedAgentIds,
    done,
    response,
  };
}

export async function archiveWorkspaceOptimistically(input: {
  client: WorkspaceArchiveClient;
  workspace: WorkspaceArchiveTarget;
  force?: boolean;
  removeWorktreeDirectory?: boolean;
}): Promise<ArchiveWorkspaceResponse> {
  return beginOptimisticWorkspaceArchive(input).response;
}

/**
 * Puts the archived row back now and asks the host to undo the archive, whether it is still
 * running or already finished. A failed undo hides the row again, unless the user archived
 * it again in the meantime.
 */
export async function undoWorkspaceArchiveOptimistically(input: {
  client: WorkspaceArchiveUndoClient;
  workspace: WorkspaceArchiveTarget;
  hidden: WorkspaceDescriptor | null;
  archivedAgentIds?: ReadonlySet<string>;
}): Promise<void> {
  const { serverId, workspaceId } = input.workspace;
  const intent = markWorkspaceArchiveUndoPending({
    serverId,
    workspaceId,
    archivedAgentIds: input.archivedAgentIds,
  });
  if (input.hidden) {
    getHostRuntimeStore().acceptWorkspaceSnapshots(serverId, [input.hidden]);
  }
  try {
    await input.client.undoWorkspaceArchive(workspaceId);
  } catch (error) {
    if (isWorkspaceArchiveIntentCurrent(intent)) {
      getHostRuntimeStore().removeWorkspaceSnapshot(serverId, workspaceId);
    }
    throw error;
  } finally {
    settleWorkspaceArchiveIntent(intent);
  }
}

export async function archiveWorkspacesOptimistically(input: {
  getClient: (serverId: string) => WorkspaceArchiveClient | null;
  workspaces: WorkspaceArchiveTarget[];
}): Promise<WorkspaceArchiveFailure[]> {
  const results = await Promise.allSettled(
    input.workspaces.map(async (workspace) => {
      const client = input.getClient(workspace.serverId);
      if (!client) {
        throw {
          serverId: workspace.serverId,
          workspaceId: workspace.workspaceId,
          error: new Error(i18n.t("sidebar.workspace.toasts.hostDisconnected")),
        } satisfies WorkspaceArchiveFailure;
      }

      try {
        await archiveWorkspaceOptimistically({
          client,
          workspace,
        });
      } catch (error) {
        throw {
          serverId: workspace.serverId,
          workspaceId: workspace.workspaceId,
          error,
        } satisfies WorkspaceArchiveFailure;
      }
    }),
  );

  return results.flatMap((result) =>
    result.status === "rejected" && isWorkspaceArchiveFailure(result.reason) ? [result.reason] : [],
  );
}
