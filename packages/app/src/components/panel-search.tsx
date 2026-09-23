import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";

import { SearchField } from "@/components/ui/search-field";

/** Which rows an Explorer list shows: archived rows appear only under "all". */
export type ArchiveScope = "active" | "all";

export function filterByArchiveScope<T extends { archived?: boolean }>(
  rows: readonly T[],
  scope: ArchiveScope,
): T[] {
  return scope === "all" ? [...rows] : rows.filter((row) => row.archived !== true);
}

function ArchiveScopeControl({
  testID,
  value,
  onValueChange,
}: {
  testID: string;
  value: ArchiveScope;
  onValueChange: (scope: ArchiveScope) => void;
}) {
  const { t } = useTranslation();
  return (
    <SegmentedControl
      size="sm"
      value={value}
      onValueChange={onValueChange}
      testID={`${testID}-archive-scope`}
      options={[
        {
          value: "active",
          label: t("panels.archiveScope.active"),
          testID: `${testID}-scope-active`,
        },
        { value: "all", label: t("panels.archiveScope.all"), testID: `${testID}-scope-all` },
      ]}
    />
  );
}

/**
 * The search box at the top of an Explorer list (Artifacts, Notes). Pass `archiveScope` to put
 * the Active / All toggle beside it.
 */
export function PanelSearchField({
  testID,
  label,
  onChangeText,
  archiveScope,
}: {
  testID: string;
  label: string;
  onChangeText: (text: string) => void;
  archiveScope?: { value: ArchiveScope; onValueChange: (scope: ArchiveScope) => void };
}) {
  const [value, setValue] = useState("");
  const handleChange = useCallback(
    (next: string) => {
      setValue(next);
      onChangeText(next);
    },
    [onChangeText],
  );
  const field = (
    <SearchField
      testID={testID}
      value={value}
      onChangeText={handleChange}
      placeholder={label}
      clearAccessibilityLabel={label}
      fullWidth
      size="sm"
      maxLength={200}
    />
  );
  if (!archiveScope) return field;
  return (
    <View style={styles.toolbar}>
      {field}
      <ArchiveScopeControl
        testID={testID}
        value={archiveScope.value}
        onValueChange={archiveScope.onValueChange}
      />
    </View>
  );
}

export function PanelSearchFailure({
  testID,
  message,
  onRetry,
}: {
  testID: string;
  message: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.failure} testID={`${testID}-error`}>
      <Text style={styles.error}>{message}</Text>
      <Button size="sm" variant="ghost" onPress={onRetry} testID={`${testID}-retry`}>
        {t("common.actions.retry")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    margin: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    backgroundColor: theme.colors.surface2,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.borderRadius.lg,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    margin: theme.spacing[2],
  },
  fieldInRow: {
    flex: 1,
    minWidth: 0,
    margin: 0,
  },
  fieldFocused: {
    outlineColor: theme.colors.accent,
    outlineOffset: 1,
    outlineStyle: "solid" as const,
    outlineWidth: 2,
  },
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: theme.spacing[2],
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
  failure: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    marginHorizontal: theme.spacing[3],
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.xs,
  },
}));
