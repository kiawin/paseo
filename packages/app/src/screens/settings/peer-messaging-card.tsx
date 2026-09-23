import React, { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { SettingsCard, SettingsRow } from "@/components/settings";

export function PeerMessagingCards({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const { config, patchConfig } = useDaemonConfig(serverId);

  const handleEnforceReachabilityChange = useCallback(
    (next: boolean) => {
      void patchConfig({
        agents: { peerMessaging: { enforceReachability: next } },
      });
    },
    [patchConfig],
  );

  const handleCwdReachabilityChange = useCallback(
    (next: boolean) => {
      void patchConfig({
        agents: { peerMessaging: { cwdReachability: next } },
      });
    },
    [patchConfig],
  );

  return (
    <>
      <SettingsCard testID="host-page-peer-messaging-enforce-card">
        <SettingsRow
          label={t("settings.host.orchestration.enforceReachability.title")}
          hint={t("settings.host.orchestration.enforceReachability.hint")}
        >
          <Switch
            value={config?.agents?.peerMessaging?.enforceReachability ?? false}
            onValueChange={handleEnforceReachabilityChange}
            disabled={!isConnected}
            accessibilityLabel={t(
              "settings.host.orchestration.enforceReachability.accessibilityLabel",
            )}
            testID="host-page-peer-messaging-enforce-switch"
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard testID="host-page-peer-messaging-cwd-card">
        <SettingsRow
          label={t("settings.host.orchestration.cwdReachability.title")}
          hint={t("settings.host.orchestration.cwdReachability.hint")}
        >
          <Switch
            value={config?.agents?.peerMessaging?.cwdReachability ?? true}
            onValueChange={handleCwdReachabilityChange}
            disabled={!isConnected}
            accessibilityLabel={t("settings.host.orchestration.cwdReachability.accessibilityLabel")}
            testID="host-page-peer-messaging-cwd-switch"
          />
        </SettingsRow>
      </SettingsCard>
    </>
  );
}
