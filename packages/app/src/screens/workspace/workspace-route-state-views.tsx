import { useCallback } from "react";
import { Text, View } from "react-native";
import { ArrowLeftToLine, RotateCw, Settings, Trash2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { LoadingState } from "@/components/ui/loading-state";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HostRefusalEmptyState } from "@/hosts/host-refusal-alert";
import { formatConnectionStatus } from "@/utils/daemons";
import { useNativeSplashHold } from "@/native-splash";
import { confirmDialog } from "@/utils/confirm-dialog";
import type {
  WorkspaceLoadingSource,
  WorkspaceRouteState,
} from "@/screens/workspace/workspace-route-state";
import type { Theme } from "@/styles/theme";

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

interface WorkspaceRouteStateActions {
  onRetryHost: () => void;
  onManageHost: () => void;
  onDismissMissingWorkspace: () => void;
  onRecoverWorkspace: () => void;
  onRetryRecoveryInspection: () => void;
  onRemoveWorktree: (input: { workspaceId: string; worktreePath: string }) => void;
  isRemovingWorktree: boolean;
}

export function renderWorkspaceRouteGate(input: {
  serverId: string;
  state: WorkspaceRouteState;
  actions: WorkspaceRouteStateActions;
}): React.ReactNode {
  switch (input.state.kind) {
    case "loading":
      return <WorkspaceLoading waitingFor={input.state.waitingFor} />;
    case "missing":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.recovery.unavailableTitle"
          hostName={input.state.hostName}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "archived":
      return (
        <ArchivedWorkspaceRecovery
          state={input.state}
          onRecover={input.actions.onRecoverWorkspace}
          onRemoveWorktree={input.actions.onRemoveWorktree}
          isRemovingWorktree={input.actions.isRemovingWorktree}
        />
      );
    case "needsHostUpgrade":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.needsHostUpgrade"
          hostName={input.state.hostName}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "unreachable":
      return (
        <WorkspaceUnreachable
          serverId={input.serverId}
          state={input.state}
          onRetry={input.actions.onRetryHost}
          onManageHost={input.actions.onManageHost}
        />
      );
    case "recoveryUnavailable":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.recovery.unavailableTitle"
          description={input.state.message}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "recoveryInspectionFailed":
      return (
        <WorkspaceRecoveryInspectionFailed
          state={input.state}
          onRetry={input.actions.onRetryRecoveryInspection}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "ready":
    case "reconnecting":
      return null;
  }
}

function getWorkspaceHostStateTitle(
  state: Extract<WorkspaceRouteState, { kind: "unreachable" }>,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (state.connectionStatus === "offline") {
    return t("workspace.route.hostOffline", { hostName: state.hostName });
  }
  return t("workspace.route.cannotReachHost", { hostName: state.hostName });
}

/**
 * The one loading state of a workspace, from the route waiting for its workspace to the content
 * waiting for its tabs. The launch splash stays up while the cache can still deliver; after that
 * the minimal spinner stays centered without text shifting it.
 */
export function WorkspaceLoading({ waitingFor }: { waitingFor: WorkspaceLoadingSource }) {
  const { t } = useTranslation();
  useNativeSplashHold(waitingFor === "cache");
  if (waitingFor === "cache") return <LoadingState testID="workspace-loading" />;
  return (
    <LoadingState
      testID="workspace-loading"
      accessibilityLabel={
        waitingFor === "connection" ? t("workspace.route.connecting") : t("workspace.route.loading")
      }
    />
  );
}

/**
 * Removing is a separate, explicit act from archiving. Archive already ran and
 * deliberately left this directory alone, so the only thing that should delete
 * it is someone choosing to.
 */
function RemoveWorktreeAction({
  workspaceId,
  worktreePath,
  onRemove,
  disabled,
  isRemoving,
}: {
  workspaceId: string;
  worktreePath: string;
  onRemove: (input: { workspaceId: string; worktreePath: string }) => void;
  disabled: boolean;
  isRemoving: boolean;
}) {
  const { t } = useTranslation();

  const handlePress = useCallback(() => {
    void (async () => {
      // Git refuses a dirty worktree, but it does not protect ignored files —
      // node_modules and .env go with it — so say that before, not after.
      const confirmed = await confirmDialog({
        title: t("workspace.route.recovery.removeWorktreeTitle"),
        message: t("workspace.route.recovery.removeWorktreeMessage", { path: worktreePath }),
        confirmLabel: t("workspace.route.recovery.removeWorktreeConfirm"),
        destructive: true,
      });
      if (!confirmed) return;
      onRemove({ workspaceId, worktreePath });
    })();
  }, [onRemove, t, workspaceId, worktreePath]);

  return (
    <Button
      size="sm"
      variant="ghost"
      leftIcon={isRemoving ? undefined : Trash2}
      onPress={handlePress}
      disabled={disabled}
      testID="workspace-recovery-remove-worktree"
    >
      {isRemoving
        ? t("workspace.route.recovery.removeWorktreeInProgress")
        : t("workspace.route.recovery.removeWorktreeAction")}
    </Button>
  );
}

function ArchivedWorkspaceRecovery({
  state,
  onRecover,
  onRemoveWorktree,
  isRemovingWorktree,
}: {
  state: Extract<WorkspaceRouteState, { kind: "archived" }>;
  onRecover: () => void;
  onRemoveWorktree: (input: { workspaceId: string; worktreePath: string }) => void;
  isRemovingWorktree: boolean;
}) {
  const { t } = useTranslation();
  const { recovery } = state;
  const isRestoring = recovery.phase === "restoring";
  let actionLabel = t("workspace.route.recovery.unarchiveAction");
  if (recovery.recovery.action === "restore") {
    actionLabel = t("workspace.route.recovery.restoreAction");
  }
  if (recovery.phase === "failed") {
    actionLabel = t("common.actions.retry");
  }
  // Only set when archive left the worktree on disk, which is the one case
  // where there is something for the person to clean up.
  const removableWorktreePath = recovery.recovery.removableWorktreePath ?? null;
  let description: string;
  if (recovery.recovery.action === "restore" && recovery.recovery.branch) {
    description = t("workspace.route.recovery.restoreDescription", {
      workspaceName: recovery.recovery.workspaceName,
      branch: recovery.recovery.branch,
    });
  } else if (recovery.recovery.action === "restore") {
    description = t("workspace.route.recovery.restoreWithoutBranchDescription", {
      workspaceName: recovery.recovery.workspaceName,
    });
  } else {
    description = t("workspace.route.recovery.unarchiveDescription", {
      workspaceName: recovery.recovery.workspaceName,
    });
  }

  return (
    <View style={styles.emptyState}>
      {isRestoring ? (
        <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
      ) : null}
      <View style={styles.textStack}>
        <Text style={styles.title}>
          {isRestoring
            ? t("workspace.route.recovery.restoringTitle")
            : t("workspace.route.recovery.archivedTitle")}
        </Text>
        <Text style={styles.description}>{description}</Text>
        {recovery.error ? (
          <Text style={styles.error} testID="workspace-recovery-error">
            {recovery.error}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button
          variant="default"
          leftIcon={isRestoring ? undefined : RotateCw}
          onPress={onRecover}
          disabled={isRestoring}
          testID="workspace-recovery-action"
        >
          {isRestoring ? t("workspace.route.recovery.restoringAction") : actionLabel}
        </Button>
        {removableWorktreePath ? (
          <RemoveWorktreeAction
            workspaceId={recovery.recovery.workspaceId}
            worktreePath={removableWorktreePath}
            onRemove={onRemoveWorktree}
            disabled={isRestoring || isRemovingWorktree}
            isRemoving={isRemovingWorktree}
          />
        ) : null}
      </View>
      {removableWorktreePath ? (
        <Text style={styles.description} testID="workspace-recovery-worktree-path">
          {removableWorktreePath}
        </Text>
      ) : null}
    </View>
  );
}

function WorkspaceRecoveryInspectionFailed({
  state,
  onRetry,
  onDismiss,
}: {
  state: Extract<WorkspaceRouteState, { kind: "recoveryInspectionFailed" }>;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>{t("workspace.route.recovery.checkFailedTitle")}</Text>
        <Text style={styles.error}>{state.error}</Text>
      </View>
      <View style={styles.actions}>
        <Button variant="default" leftIcon={RotateCw} onPress={onRetry}>
          {t("common.actions.retry")}
        </Button>
        <Button variant="outline" leftIcon={ArrowLeftToLine} onPress={onDismiss}>
          {t("common.actions.back")}
        </Button>
      </View>
    </View>
  );
}

function WorkspaceUnreachable({
  serverId,
  state,
  onRetry,
  onManageHost,
}: {
  serverId: string;
  state: Extract<WorkspaceRouteState, { kind: "unreachable" }>;
  onRetry: () => void;
  onManageHost: () => void;
}) {
  const { t } = useTranslation();

  if (state.helloRejection) {
    return (
      <HostRefusalEmptyState
        serverId={serverId}
        hostName={state.hostName}
        rejection={state.helloRejection}
        onManageHost={onManageHost}
        testID="workspace-unreachable-refusal"
        testIDPrefix="workspace-refusal"
      />
    );
  }

  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>{getWorkspaceHostStateTitle(state, t)}</Text>
        <Text style={styles.description}>
          {t("workspace.route.hostStatus", {
            status: formatConnectionStatus(state.connectionStatus),
          })}
        </Text>
        {state.lastError ? (
          <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
            <TooltipTrigger asChild>
              <Text style={styles.error} numberOfLines={3}>
                {state.lastError}
              </Text>
            </TooltipTrigger>
            <TooltipContent side="top" align="center" offset={8}>
              <Text style={styles.errorTooltip}>{state.lastError}</Text>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button variant="default" leftIcon={RotateCw} onPress={onRetry}>
          {t("common.actions.retry")}
        </Button>
        <Button variant="outline" leftIcon={Settings} onPress={onManageHost}>
          {t("workspace.route.manageHost")}
        </Button>
      </View>
    </View>
  );
}

function WorkspaceEmptyState({
  titleKey,
  hostName,
  description,
  onDismiss,
}: {
  titleKey: "workspace.route.needsHostUpgrade" | "workspace.route.recovery.unavailableTitle";
  hostName?: string;
  description?: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>{t(titleKey)}</Text>
        <Text style={styles.description}>{description ?? hostName}</Text>
      </View>
      <View style={styles.actions}>
        <Button variant="default" leftIcon={ArrowLeftToLine} onPress={onDismiss}>
          {t("common.actions.back")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[6],
  },
  textStack: {
    alignItems: "center",
    gap: theme.spacing[2],
    maxWidth: 520,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    textAlign: "center",
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    lineHeight: Math.round(theme.fontSize.base * 1.4),
    textAlign: "center",
  },
  errorTooltip: {
    color: theme.colors.popoverForeground,
    fontSize: theme.fontSize.base,
    maxWidth: 420,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
}));
