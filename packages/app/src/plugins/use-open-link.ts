import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PluginLinkKind } from "@getpaseo/plugin/client";
import { useAssistantFileLinkResolverContext } from "@/assistant-file-links/provider";
import { isElectronRuntime } from "@/desktop/host";
import { DEFAULT_APP_SETTINGS, loadAppSettingsFromStorage } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { isHttpUrl } from "@/utils/http-url";
import { openLink } from "@/utils/open-link";

/** Use the containing workspace's opener; screens without a workspace open externally. */
export function useOpenLink(kind: PluginLinkKind = "agent"): (url: string) => Promise<void> {
  const queryClient = useQueryClient();
  const { configRef } = useAssistantFileLinkResolverContext();
  return useCallback(
    async (url: string) => {
      if (!isHttpUrl(url)) return;
      const isElectron = isElectronRuntime();
      const openInBrowserTab = configRef.current.onOpenUrlInBrowserTab;
      // Rendering a Markdown message should never start a settings query. Read the preference
      // only when opening a link on a surface that can own an in-app browser tab.
      const settings =
        isElectron && openInBrowserTab
          ? await queryClient
              .ensureQueryData({
                queryKey: APP_SETTINGS_QUERY_KEY,
                queryFn: () => loadAppSettingsFromStorage(),
                gcTime: Infinity,
              })
              .catch(() => DEFAULT_APP_SETTINGS)
          : DEFAULT_APP_SETTINGS;
      const behavior = kind === "forge" ? settings.forgeLinkBehavior : settings.agentLinkBehavior;
      await openLink({ url, behavior, isElectron, openInBrowserTab });
    },
    [configRef, kind, queryClient],
  );
}
