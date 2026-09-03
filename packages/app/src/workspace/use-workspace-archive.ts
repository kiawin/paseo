import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useToast } from "@/contexts/toast-context";
import {
  confirmRiskyWorktreeArchive,
  createWorktreeArchiveWarningLabels,
  readWorktreeArchiveRisk,
  type WorktreeArchiveWarningLabels,
} from "@/git/worktree-archive-warning";
import { confirmDialog } from "@/utils/confirm-dialog";
import type { WorktreeRemovalRefusal } from "@getpaseo/protocol/messages";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { getCurrentWorkspaceArchiveImpact } from "@/workspace/archive-impact";
import { archiveWorkspaceWithUndo, supportsWorkspaceArchiveUndo } from "@/workspace/archive-undo";
import {
  archiveWorkspaceOptimistically,
  isWorkspaceArchiveAttemptPending,
  isWorkspaceArchiveIndicatorVisible,
  runWorkspaceArchiveAttempt,
  subscribeWorkspaceArchiveAttempts,
  type WorkspaceArchiveConfirmContext,
  type WorkspaceArchiveTarget,
} from "@/workspace/workspace-archive";

function purgeArchivedWorkspaceState(input: { serverId: string; workspaceId: string }): void {
  const workspaceKey = buildWorkspaceTabPersistenceKey(input);
  if (workspaceKey) {
    useWorkspaceLayoutStore.getState().purgeWorkspace(workspaceKey);
  }
}

export interface ArchiveWorkspaceInput {
  serverId: string;
  workspaceId: string;
  workspaceKind: WorkspaceDescriptor["workspaceKind"];
  workspaceDirectory: string;
  name: string;
  /** Labels the warning's line counts. Whether to warn comes from the host's git state. */
  diffStat?: { additions: number; deletions: number } | null;
  warningLabels?: WorktreeArchiveWarningLabels;
  /** Runs once the archive starts, with the workspace being archived. */
  onArchiveStarted: (workspace: WorkspaceArchiveTarget) => void;
  onSetHiding?: (hiding: boolean) => void;
}

export interface WorkspaceArchiveController {
  archive: () => void;
  /** True from the press until the archive starts or you cancel it, wherever it was pressed. */
  isConfirming: boolean;
  /** True only after a brief delay while waiting on the host's pre-archive check. */
  isShowingArchiveIndicator: boolean;
  /**
   * Archive, and delete the worktree directory with it.
   *
   * Archive on its own leaves a worktree cut outside Paseo's managed root
   * alone, so this is the only way to ask for the directory from the sidebar.
   */
  deleteWithWorktree: () => void;
}

/**
 * Git kept the directory. The workspace is archived either way, so this is the
 * only moment the person hears about it.
 */
function keptWorktreeReasonKey(refusal: WorktreeRemovalRefusal | null | undefined): string {
  switch (refusal) {
    case "dirty":
      return "sidebar.workspace.toasts.worktreeKeptDirty";
    case "locked":
      return "sidebar.workspace.toasts.worktreeKeptLocked";
    case "not_a_worktree":
      return "sidebar.workspace.toasts.worktreeKeptUnrecognised";
    default:
      return "sidebar.workspace.toasts.worktreeKeptUnknown";
  }
}

export function useWorkspaceArchive(input: ArchiveWorkspaceInput): WorkspaceArchiveController {
  const {
    serverId,
    workspaceId,
    workspaceKind,
    workspaceDirectory,
    name,
    diffStat,
    warningLabels: customWarningLabels,
    onArchiveStarted,
    onSetHiding,
  } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const warningLabels = useMemo(
    () => customWarningLabels ?? createWorktreeArchiveWarningLabels(t),
    [customWarningLabels, t],
  );
  // The archive starts after the host answers and you confirm. By then you may have opened another
  // workspace, so the redirect reads the selection from the latest render.
  const onArchiveStartedRef = useRef(onArchiveStarted);
  onArchiveStartedRef.current = onArchiveStarted;

  const archiveWorkspaceRecord = useCallback(
    async (options?: { force?: boolean; removeWorktreeDirectory?: boolean }) => {
      const client = getHostRuntimeStore().getClient(serverId);
      if (!client) {
        toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
        return;
      }
      const workspace = { serverId, workspaceId };
      onSetHiding?.(true);
      try {
        onArchiveStartedRef.current(workspace);
        if (
          options?.force !== true &&
          options?.removeWorktreeDirectory !== true &&
          supportsWorkspaceArchiveUndo(serverId)
        ) {
          await archiveWorkspaceWithUndo({
            client,
            workspace,
            toast,
            onArchiveCommitted: () => purgeArchivedWorkspaceState(workspace),
          });
        } else {
          // COMPAT(workspaceArchiveUndo): hosts before v0.15.3 cannot undo; remove after 2027-05-06.
          const outcome = await archiveWorkspaceOptimistically({
            client,
            workspace,
            ...(options?.force === true ? { force: true } : {}),
            ...(options?.removeWorktreeDirectory === true ? { removeWorktreeDirectory: true } : {}),
          });
          purgeArchivedWorkspaceState(workspace);
          if (outcome.worktreeDirectoryRemoved === false) {
            toast.error(t(keptWorktreeReasonKey(outcome.worktreeRemovalRefusal)));
          }
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
        );
      } finally {
        onSetHiding?.(false);
      }
    },
    [onSetHiding, serverId, t, toast, workspaceId],
  );

  // Ask the host what the archive would lose (combined with any running agents).
  const confirmWorktreeArchive = useCallback(
    async (context: WorkspaceArchiveConfirmContext): Promise<{ force: boolean } | null> => {
      const client = getHostRuntimeStore().getClient(serverId);
      if (!client) {
        toast.error(t("sidebar.workspace.toasts.hostDisconnected"));
        return null;
      }
      const risk = await readWorktreeArchiveRisk(client, workspaceDirectory).catch(
        (error: unknown) => {
          toast.error(
            error instanceof Error ? error.message : t("sidebar.workspace.toasts.archiveFailed"),
          );
          return null;
        },
      );
      if (!risk) {
        return null;
      }
      const { runningAgentCount } = getCurrentWorkspaceArchiveImpact({ serverId, workspaceId });
      const confirmed = await confirmRiskyWorktreeArchive(
        {
          workspaceName: name,
          diffStat,
          ...risk,
          ...(runningAgentCount > 0 ? { runningAgentCount } : {}),
        },
        warningLabels,
        { onPromptOpen: context.onAwaitingConfirmation },
      );
      return confirmed ? { force: risk.isDirty === true } : null;
    },
    [diffStat, name, serverId, t, toast, warningLabels, workspaceDirectory, workspaceId],
  );

  const confirmRunningAgentsArchive = useCallback(
    async (context: WorkspaceArchiveConfirmContext): Promise<{ force: boolean } | null> => {
      const { runningAgentCount } = getCurrentWorkspaceArchiveImpact({ serverId, workspaceId });
      if (runningAgentCount === 0) {
        return { force: false };
      }
      const confirmed = await confirmRiskyWorktreeArchive(
        {
          workspaceName: name,
          runningAgentCount,
        },
        warningLabels,
        { onPromptOpen: context.onAwaitingConfirmation },
      );
      return confirmed ? { force: false } : null;
    },
    [name, serverId, warningLabels, workspaceId],
  );

  const readIsConfirming = useCallback(
    () => isWorkspaceArchiveAttemptPending({ serverId, workspaceId }),
    [serverId, workspaceId],
  );
  const isConfirming = useSyncExternalStore(
    subscribeWorkspaceArchiveAttempts,
    readIsConfirming,
    readIsConfirming,
  );
  const readIsShowingArchiveIndicator = useCallback(
    () => isWorkspaceArchiveIndicatorVisible({ serverId, workspaceId }),
    [serverId, workspaceId],
  );
  const isShowingArchiveIndicator = useSyncExternalStore(
    subscribeWorkspaceArchiveAttempts,
    readIsShowingArchiveIndicator,
    readIsShowingArchiveIndicator,
  );

  const archive = useCallback(() => {
    let confirm:
      | ((context: WorkspaceArchiveConfirmContext) => Promise<{ force: boolean } | null>)
      | undefined;
    if (workspaceKind === "worktree") {
      confirm = confirmWorktreeArchive;
    } else if (getCurrentWorkspaceArchiveImpact({ serverId, workspaceId }).runningAgentCount > 0) {
      confirm = confirmRunningAgentsArchive;
    }
    void runWorkspaceArchiveAttempt({
      workspace: { serverId, workspaceId },
      confirm,
      archive: archiveWorkspaceRecord,
    });
  }, [
    archiveWorkspaceRecord,
    confirmRunningAgentsArchive,
    confirmWorktreeArchive,
    serverId,
    workspaceId,
    workspaceKind,
  ]);

  const deleteWithWorktree = useCallback(() => {
    void (async () => {
      // One dialog, not two: it already says what archive's risky-worktree
      // warning says, plus the part only deletion has — ignored files go too.
      const confirmed = await confirmDialog({
        title: t("sidebar.workspace.confirmations.deleteTitle"),
        message: t("sidebar.workspace.confirmations.deleteMessage", { workspaceName: name }),
        confirmLabel: t("sidebar.workspace.confirmations.deleteConfirm"),
        destructive: true,
      });
      if (!confirmed) {
        return;
      }
      await archiveWorkspaceRecord({ removeWorktreeDirectory: true });
    })();
  }, [archiveWorkspaceRecord, name, t]);

  return {
    archive,
    isConfirming,
    isShowingArchiveIndicator,
    deleteWithWorktree,
  };
}
