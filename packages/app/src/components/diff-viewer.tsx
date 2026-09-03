import React from "react";
import { useTranslation } from "react-i18next";
import { View, Text, ScrollView as RNScrollView } from "react-native";
import { ScrollView as GHScrollView } from "react-native-gesture-handler";
import { StyleSheet } from "react-native-unistyles";
import type { DiffLine } from "@/utils/tool-call-parsers";
import { buildChatSplitDiffRows, type ChatSplitDiffRow } from "@/utils/chat-split-diff";
import { diffLinePrefix } from "@/utils/diff-highlight";
import { syntaxTokenStyleFor } from "@/styles/syntax-token-styles";
import { getCodeInsets } from "./code-insets";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { isWeb } from "@/constants/platform";
import { ScrollView } from "@/components/ui/scroll-view";

// Horizontal code scrolls through the shared ScrollView, which keeps its swipes from the mobile
// panels. Vertical section scrolling keeps its own scroller.
const SectionScrollView = isWeb ? RNScrollView : GHScrollView;

interface DiffViewerProps {
  diffLines: DiffLine[];
  emptyLabel?: string;
  fillAvailableHeight?: boolean;
  /** Render removals and their replacements as two aligned columns. Needs width; see the caller. */
  split?: boolean;
  /**
   * Clip long lines at the edge instead of scrolling them. A preview that has to be scrolled
   * sideways to be read is not a preview, and on touch the sideways scroller fights the list it
   * sits in.
   */
  clipHorizontally?: boolean;
  /** Break long lines at the edge so nothing scrolls sideways. */
  wrap?: boolean;
}

function DiffLineRow({ line, wrap }: { line: DiffLine; wrap: boolean }) {
  const lineContainerStyle = React.useMemo(
    () => [
      styles.line,
      line.type === "header" && styles.headerLine,
      line.type === "add" && styles.addLine,
      line.type === "remove" && styles.removeLine,
      line.type === "context" && styles.contextLine,
    ],
    [line.type],
  );

  return (
    <View style={lineContainerStyle}>
      <DiffLineBody line={line} wrap={wrap} />
    </View>
  );
}

function DiffLineBody({ line, wrap }: { line: DiffLine; wrap: boolean }) {
  const baseTextStyle = wrap ? [styles.lineText, styles.wrapText] : styles.lineText;
  const plainLineTextStyle = [
    baseTextStyle,
    line.type === "header" && styles.headerText,
    line.type === "add" && styles.addText,
    line.type === "remove" && styles.removeText,
    line.type === "context" && styles.contextText,
  ];
  const prefixStyle = React.useMemo(
    () => [
      line.type === "add" && styles.addText,
      line.type === "remove" && styles.removeText,
      line.type === "context" && styles.contextText,
    ],
    [line.type],
  );

  if (line.tokens) {
    return (
      <Text style={baseTextStyle}>
        <Text style={prefixStyle}>{diffLinePrefix(line)}</Text>
        <DiffTokens tokens={line.tokens} lineType={line.type} />
      </Text>
    );
  }

  if (line.segments) {
    return (
      <Text style={baseTextStyle}>
        <Text style={line.type === "add" ? styles.addText : styles.removeText}>
          {line.content[0]}
        </Text>
        {line.segments.map((segment) => (
          <DiffSegment
            key={`${segment.changed ? "c" : "u"}:${segment.text}`}
            segment={segment}
            lineType={line.type}
          />
        ))}
      </Text>
    );
  }

  return <Text style={plainLineTextStyle}>{line.content}</Text>;
}

function SplitDiffCell({ line, wrap }: { line: DiffLine | null; wrap: boolean }) {
  const cellStyle = React.useMemo(
    () => [
      styles.splitCell,
      line === null && styles.absentCell,
      line?.type === "add" && styles.addLine,
      line?.type === "remove" && styles.removeLine,
      line?.type === "context" && styles.contextLine,
    ],
    [line],
  );

  return <View style={cellStyle}>{line ? <DiffLineBody line={line} wrap={wrap} /> : null}</View>;
}

function SplitDiffRowView({ row, wrap }: { row: ChatSplitDiffRow; wrap: boolean }) {
  if (row.kind === "header") {
    return (
      <View style={[styles.line, styles.headerLine]}>
        <DiffLineBody line={row.line} wrap={wrap} />
      </View>
    );
  }

  return (
    <View style={styles.splitRow}>
      <SplitDiffCell line={row.left} wrap={wrap} />
      <SplitDiffCell line={row.right} wrap={wrap} />
    </View>
  );
}

function DiffTokens({
  tokens,
  lineType,
}: {
  tokens: NonNullable<DiffLine["tokens"]>;
  lineType: DiffLine["type"];
}) {
  const keyed = React.useMemo(
    () => tokens.map((token, index) => ({ key: `${index}-${token.text}`, token })),
    [tokens],
  );
  return (
    <>
      {keyed.map(({ key, token }) => (
        <Text
          key={key}
          style={[
            token.style ? syntaxTokenStyleFor(token.style) : undefined,
            token.changed && wordHighlightStyle(lineType),
          ]}
        >
          {token.text}
        </Text>
      ))}
    </>
  );
}

function wordHighlightStyle(lineType: DiffLine["type"]) {
  if (lineType === "add") return styles.addHighlight;
  if (lineType === "remove") return styles.removeHighlight;
}

function DiffSegment({
  segment,
  lineType,
}: {
  segment: NonNullable<DiffLine["segments"]>[number];
  lineType: DiffLine["type"];
}) {
  const segmentStyle = React.useMemo(
    () => [
      lineType === "add" ? styles.addText : styles.removeText,
      segment.changed && wordHighlightStyle(lineType),
    ],
    [lineType, segment.changed],
  );
  return <Text style={segmentStyle}>{segment.text}</Text>;
}

export function DiffViewer({
  diffLines,
  emptyLabel,
  fillAvailableHeight = false,
  split = false,
  clipHorizontally = false,
  wrap = false,
}: DiffViewerProps) {
  const { t } = useTranslation();
  const resolvedEmptyLabel = emptyLabel ?? t("diffViewer.empty");

  const outerScrollStyle = React.useMemo(
    () => [styles.verticalScroll, fillAvailableHeight && styles.fillHeight],
    [fillAvailableHeight],
  );
  const linesContainerStyle = React.useMemo(
    () => [styles.linesContainer, wrap && styles.linesContainerWrap],
    [wrap],
  );
  const keyedDiffLines = React.useMemo(
    () => diffLines.map((line, index) => ({ key: `${index}-${line.type}-${line.content}`, line })),
    [diffLines],
  );
  const keyedSplitRows = React.useMemo(
    () =>
      split
        ? buildChatSplitDiffRows(diffLines).map((row, index) => ({
            key:
              row.kind === "header"
                ? `${index}-header-${row.line.content}`
                : `${index}-pair-${row.left?.content ?? ""}-${row.right?.content ?? ""}`,
            row,
          }))
        : [],
    [split, diffLines],
  );
  const webVerticalContentStyle = React.useMemo(
    () => [styles.verticalContent, fillAvailableHeight && styles.fillHeight],
    [fillAvailableHeight],
  );

  if (!diffLines.length) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>{resolvedEmptyLabel}</Text>
      </View>
    );
  }

  const lines = (
    <View style={linesContainerStyle} dataSet={CODE_SURFACE_DATASET} testID="diff-viewer-lines">
      {split
        ? keyedSplitRows.map(({ key, row }) => <SplitDiffRowView key={key} row={row} wrap={wrap} />)
        : keyedDiffLines.map(({ key, line }) => <DiffLineRow key={key} line={line} wrap={wrap} />)}
    </View>
  );

  const horizontalScroll =
    clipHorizontally || wrap ? (
      <View style={styles.horizontalClip}>{lines}</View>
    ) : (
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator
        contentContainerStyle={styles.horizontalContent}
      >
        {lines}
      </ScrollView>
    );

  // Capped tool details own vertical scrolling outside the diff.
  if (!fillAvailableHeight) return horizontalScroll;

  const content = (
    <SectionScrollView
      style={outerScrollStyle}
      contentContainerStyle={webVerticalContentStyle}
      nestedScrollEnabled
      showsVerticalScrollIndicator
    >
      {horizontalScroll}
    </SectionScrollView>
  );

  return content;
}

const styles = StyleSheet.create((theme) => {
  const insets = getCodeInsets(theme);

  return {
    verticalScroll: {},
    fillHeight: {
      flex: 1,
      minHeight: 0,
    },
    verticalContent: {
      flexGrow: 1,
      paddingBottom: insets.extraBottom,
    },
    // Line backgrounds reach the edge of the viewport by layout alone, however it is resized.
    horizontalContent: {
      minWidth: "100%",
      flexDirection: "column" as const,
    },
    horizontalClip: {
      flexDirection: "column" as const,
      paddingRight: insets.extraRight,
      overflow: "hidden" as const,
    },
    linesContainer: {
      minWidth: "100%",
      alignSelf: "flex-start",
      padding: insets.padding,
    },
    linesContainerWrap: {
      alignSelf: "stretch",
    },
    line: {
      minWidth: "100%",
      // Room past the end of the longest line. Inside the row, so it costs short rows no gutter.
      paddingRight: insets.extraRight,
      paddingVertical: theme.spacing[1],
    },
    lineText: {
      fontFamily: theme.fontFamily.mono,
      fontSize: theme.fontSize.code,
      color: theme.colors.foreground,
      ...(isWeb
        ? {
            whiteSpace: "pre",
            overflowWrap: "normal",
          }
        : null),
    },
    wrapText: {
      flexShrink: 1,
      minWidth: 0,
      ...(isWeb
        ? {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }
        : null),
    },
    headerLine: {
      backgroundColor: theme.colors.surface1,
    },
    headerText: {
      color: theme.colors.foregroundMuted,
    },
    addLine: {
      backgroundColor: "rgba(46, 160, 67, 0.15)",
    },
    addText: {
      color: theme.colors.foreground,
    },
    removeLine: {
      backgroundColor: "rgba(248, 81, 73, 0.1)",
    },
    removeText: {
      color: theme.colors.foreground,
    },
    addHighlight: {
      backgroundColor: "rgba(46, 160, 67, 0.4)",
    },
    removeHighlight: {
      backgroundColor: "rgba(248, 81, 73, 0.35)",
    },
    contextLine: {
      backgroundColor: theme.colors.surface1,
    },
    splitRow: {
      flexDirection: "row" as const,
      minWidth: "100%",
    },
    splitCell: {
      flex: 1,
      flexBasis: 0,
      minWidth: 0,
      paddingVertical: theme.spacing[1],
      paddingHorizontal: theme.spacing[1],
      borderRightWidth: 1,
      borderRightColor: theme.colors.border,
      // Diff text is whiteSpace: "pre", so a long line would paint over the other column
      // instead of stopping at the divider.
      overflow: "hidden" as const,
    },
    // No content on this side of the pair. Web draws the reference's diagonal hatch; other
    // platforms get a flat muted fill, which reads the same at a glance.
    absentCell: {
      backgroundColor: theme.colors.surface2,
      ...(isWeb
        ? {
            backgroundImage:
              "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(127,127,127,0.18) 4px, rgba(127,127,127,0.18) 8px)",
          }
        : null),
    },
    contextText: {
      color: theme.colors.foregroundMuted,
    },
    emptyState: {
      padding: theme.spacing[4],
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    emptyText: {
      fontSize: theme.fontSize.base,
      color: theme.colors.foregroundMuted,
    },
  };
});
