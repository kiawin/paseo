import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ProjectIconView } from "@/components/project-icon-view";
import { SettingsCard, SettingsItemRow, SettingsSection } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useToast } from "@/contexts/toast-context";
import { useProjects, type ProjectHostError } from "@/hooks/use-projects";
import { useProjectIcons } from "@/projects/icons";
import { createProjectIconTarget } from "@/projects/icon-target";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { toErrorMessage } from "@/utils/error-messages";
import type { ProjectHostEntry, ProjectSummary } from "@/utils/projects";

interface ProjectsScreenProps {
  serverId: string;
  /** The project whose page is open beside this list, or null. */
  selectedProjectId: string | null;
  onOpenProject: (projectId: string) => void;
}

interface HostProject {
  project: ProjectSummary;
  host: ProjectHostEntry;
}

export default function ProjectsScreen({
  serverId,
  selectedProjectId,
  onOpenProject,
}: ProjectsScreenProps) {
  const { t } = useTranslation();
  const { projects, hostErrors, isLoading } = useProjects();
  const hostProjects = useMemo<HostProject[]>(
    () =>
      projects.flatMap((project) =>
        project.hosts
          .filter((host) => host.serverId === serverId)
          .map((host) => ({ project, host })),
      ),
    [projects, serverId],
  );
  const shownProjects = useMemo(
    () => hostProjects.filter(({ host }) => !host.hidden),
    [hostProjects],
  );
  const hiddenProjects = useMemo(
    () => hostProjects.filter(({ host }) => host.hidden),
    [hostProjects],
  );
  const scopedErrors = hostErrors.filter((error) => error.serverId === serverId);
  const iconTargets = useMemo(
    () =>
      hostProjects.flatMap(({ project, host }) => {
        const target = createProjectIconTarget({
          projectViewKey: project.viewKey,
          placement: { ...host, iconWorkingDir: host.repoRoot },
        });
        return target ? [target] : [];
      }),
    [hostProjects],
  );
  const iconDataByProjectViewKey = useProjectIcons({
    projects: iconTargets,
  });

  if (isLoading && hostProjects.length === 0) {
    return (
      <View style={styles.centered} testID="projects-list">
        <LoadingSpinner size="large" color={styles.spinnerColor.color} />
      </View>
    );
  }

  if (hostProjects.length === 0) {
    return (
      <View style={styles.centered} testID="projects-list">
        <Text style={styles.emptyText}>{t("sidebar.project.empty.title")}</Text>
      </View>
    );
  }

  return (
    <View testID="projects-list">
      {scopedErrors.length > 0 ? <HostErrorsBanner errors={scopedErrors} /> : null}
      {shownProjects.length > 0 ? (
        <SettingsCard>
          {shownProjects.map(({ project, host }) => (
            <ProjectRow
              key={host.projectId}
              project={project}
              host={host}
              iconDataUri={iconDataByProjectViewKey.get(project.viewKey) ?? null}
              selected={host.projectId === selectedProjectId}
              onOpenProject={onOpenProject}
            />
          ))}
        </SettingsCard>
      ) : null}
      {hiddenProjects.length > 0 ? (
        <SettingsSection
          title={t("settings.projectList.hiddenTitle")}
          info={t("settings.projectList.hiddenInfo")}
          style={shownProjects.length > 0 ? styles.hiddenSection : undefined}
          testID="projects-hidden"
        >
          <SettingsCard>
            {hiddenProjects.map(({ project, host }) => (
              <HiddenProjectRow
                key={host.projectId}
                project={project}
                host={host}
                iconDataUri={iconDataByProjectViewKey.get(project.viewKey) ?? null}
                selected={host.projectId === selectedProjectId}
                onOpenProject={onOpenProject}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </View>
  );
}

function HostErrorsBanner({ errors }: { errors: ProjectHostError[] }) {
  const { t } = useTranslation();
  return (
    <View style={styles.errorsBanner} testID="projects-host-errors">
      {errors.map((error) => (
        <Text key={error.serverId} style={styles.errorsBannerText}>
          {t("settings.projectList.hostLoadFailed", {
            hostName: error.serverName,
            message: error.message,
          })}
        </Text>
      ))}
    </View>
  );
}

interface ProjectRowProps {
  project: ProjectSummary;
  host: ProjectHostEntry;
  iconDataUri: string | null;
  control?: ReactNode;
  selected: boolean;
  onOpenProject: (projectId: string) => void;
}

function ProjectRow({
  project,
  host,
  iconDataUri,
  control,
  selected,
  onOpenProject,
}: ProjectRowProps) {
  const { t } = useTranslation();
  const { viewKey } = project;
  const { projectName } = host;
  const handleNavigate = useCallback(() => {
    onOpenProject(host.projectId);
  }, [host.projectId, onOpenProject]);

  const leading = useMemo(
    () => (
      <View style={styles.leading}>
        <ProjectRowIcon
          iconDataUri={iconDataUri}
          projectName={projectName}
          projectViewKey={viewKey}
        />
      </View>
    ),
    [iconDataUri, projectName, viewKey],
  );

  return (
    <SettingsItemRow
      leading={leading}
      control={control}
      label={projectName}
      onPress={handleNavigate}
      selected={selected}
      accessibilityLabel={t("settings.projectList.editProject", { projectName })}
      testID={`project-row-${viewKey}`}
    />
  );
}

/** A project left out of the sidebar: the name still opens its settings, and Show puts it back. */
function HiddenProjectRow({
  project,
  host,
  iconDataUri,
  selected,
  onOpenProject,
}: ProjectRowProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(host.serverId);
  const { viewKey } = project;
  const { projectName } = host;
  const [isShowing, setIsShowing] = useState(false);
  const handleShow = useCallback(() => {
    if (!client) {
      toast.error(t("sidebar.project.toasts.hostDisconnected"));
      return;
    }
    setIsShowing(true);
    // On success the project.update moves this row back to the shown list.
    void client
      .setProjectHidden(host.projectId, false)
      .catch((error) => toast.error(toErrorMessage(error)))
      .finally(() => setIsShowing(false));
  }, [client, host.projectId, t, toast]);

  const showControl = useMemo(
    () => (
      <Button
        variant="secondary"
        size="sm"
        onPress={handleShow}
        loading={isShowing}
        accessibilityLabel={t("settings.projectList.showProject", { projectName })}
        testID={`project-show-${viewKey}`}
      >
        {t("settings.projectList.show")}
      </Button>
    ),
    [handleShow, isShowing, projectName, t, viewKey],
  );

  return (
    <View testID={`project-hidden-row-${viewKey}`}>
      <ProjectRow
        project={project}
        host={host}
        iconDataUri={iconDataUri}
        selected={selected}
        onOpenProject={onOpenProject}
        control={showControl}
      />
    </View>
  );
}

function ProjectRowIcon({
  iconDataUri,
  projectName,
  projectViewKey,
}: {
  iconDataUri: string | null;
  projectName: string;
  projectViewKey: string;
}) {
  const initial = projectName.trim().charAt(0).toUpperCase() || "?";
  return (
    <ProjectIconView
      iconDataUri={iconDataUri}
      initial={initial}
      projectViewKey={projectViewKey}
      size={16}
      textStyle={styles.iconFallbackText}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[6],
  },
  emptyText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  errorsBanner: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
    padding: theme.spacing[3],
    marginBottom: theme.spacing[3],
    gap: theme.spacing[1],
  },
  errorsBannerText: {
    color: theme.colors.palette.red[300],
    fontSize: theme.fontSize.sm,
  },
  hiddenSection: {
    marginTop: theme.spacing[6],
  },
  leading: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  iconFallbackText: {
    fontSize: theme.fontSize.sm,
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
}));
