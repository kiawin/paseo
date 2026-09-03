import { usePromptLanguage } from "@/agent-commands";
import { AppearanceText } from "@/appearance/text";
import { useDisclosureHold } from "@/agent-stream/disclosure";
import { MessageAuthor, MessagePreview, MessageSender } from "@/components/user-message";
import { useStableEvent } from "@/hooks/use-stable-event";
import { AssistantForkMenu, type AssistantForkTarget } from "@/components/assistant-fork-menu";
import { TurnMetricsButton } from "@/components/turn-metrics";
import { CompactMessageAttachments } from "@/components/message-attachments";
import { MarkdownRenderer } from "@/components/markdown/renderer";
import { createMarkdownStyles } from "@/components/markdown/styles";
import {
  hasRewindCapabilities,
  isRewindableMessage,
  UserMessageRewindMenu,
} from "@/components/rewind";
import { TaskListRow } from "@/components/task-list-row";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useIsCompactFormFactor } from "@/constants/layout";
import { MESSAGE_TEXT_DATASET } from "@/constants/message-text";
import { isNative, isWeb } from "@/constants/platform";
import {
  useMeasuredWidth,
  type MeasuredWidth,
  type MeasuredWidthReader,
} from "@/hooks/use-measured-width";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { usePointerCapabilities } from "@/hooks/pointer-capabilities";
import { useRevealsWithoutHover } from "@/hooks/hover-reveal";
import { useRevealedText, type MarkdownPhase } from "@/hooks/use-revealed-text";
import { PromptText } from "@/rich-text";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { LabelShimmer, useLabelMeasurements } from "@/components/label-shimmer";
import type { QualifierPaint, RenderQualifier } from "@/components/row-qualifier";
import type {
  ResolvedAuthor,
  TaskActivity,
  TodoEntry,
  UserMessageImageAttachment,
} from "@/types/stream";
import { setAssistantMessageHeight } from "@/utils/assistant-message-height-estimate";
import { isRenderProfileEnabled } from "@/utils/render-profiler";
import { writeMarkdownToRichClipboard } from "@/utils/rich-clipboard";
import { getDefaultMarkdownClipboardEnvironment } from "@/utils/rich-clipboard-default-environment";
import { formatDuration, formatMessageTimestamp } from "@/utils/time";
import { useToolCallExpanded } from "@/tool-calls/expansion-context";
import { useToolCallPresentation } from "@/tool-calls/use-tool-call-presentation";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { AgentMessage } from "@getpaseo/protocol/agent-message";
import type {
  AgentCapabilityFlags,
  AgentMetric,
  AgentProvider,
  ProviderSwitchContextSummary,
  ToolCallDetail,
  McpToolIdentity,
} from "@getpaseo/protocol/agent-types";
import type { AgentAttachment } from "@getpaseo/protocol/messages";
import ArrowRightLeft from "lucide-react-native/icons/arrow-right-left";
import Check from "lucide-react-native/icons/check";
import CheckSquare from "lucide-react-native/icons/square-check-big";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import CircleDot from "lucide-react-native/icons/circle-dot";
import Copy from "lucide-react-native/icons/copy";
import FileSymlink from "lucide-react-native/icons/file-symlink";
import Info from "lucide-react-native/icons/info";
import MicVocal from "lucide-react-native/icons/mic-vocal";
import Plus from "lucide-react-native/icons/plus";
import Scissors from "lucide-react-native/icons/scissors";
import TriangleAlertIcon from "lucide-react-native/icons/triangle-alert";
import XCircle from "lucide-react-native/icons/circle-x";
import type { ComponentType, ReactNode } from "react";
import * as React from "react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Pressable,
  StyleProp,
  Text,
  View,
  ViewStyle,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type TextStyle,
} from "react-native";
import type { MarkdownStyle } from "react-native-enriched-markdown";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { capAssistantMessageForRender, getUtf8ByteLength } from "./assistant-message-render-limit";
import { getTurnDurationLabel } from "./assistant-turn-footer-label";
import { getCompactionMarkerLabel } from "./message-compaction-label";
import { useAppSettings } from "@/hooks/use-settings";
import { useCopyFeedback } from "@/hooks/use-copy-feedback";
import { canPressDetailSurface } from "./expandable-badge-press";
import { hasActiveTextSelection } from "@/utils/text-selection";
import { PlanCard } from "./plan-card";
import { ToolCallDetailsContent } from "./tool-call-details";
import { useToolCallSheet } from "./tool-call-sheet";
export type { InlinePathTarget } from "@/assistant-file-links";
export type { AssistantForkTarget };

interface UserMessageProps {
  /** The timeline item's id, which keeps the message's expanded state. */
  itemId: string;
  sender?: AgentMessage["sender"];
  /**
   * Names the human who wrote the prompt above its bubble; null when the thread is solo. Pass the
   * same object for the same author, so a row that did not change stays memoized.
   */
  author?: ResolvedAuthor | null;
  serverId?: string;
  agentId?: string;
  messageId?: string;
  message: string;
  images?: UserMessageImageAttachment[];
  attachments?: AgentAttachment[];
  timestamp: number;
  capabilities?: AgentCapabilityFlags;
  client?: DaemonClient | null;
  isFirstInGroup?: boolean;
  isLastInGroup?: boolean;
  isPending?: boolean;
  disableOuterSpacing?: boolean;
}

const MessageOuterSpacingContext = createContext(false);

export function MessageOuterSpacingProvider({
  disableOuterSpacing,
  children,
}: {
  disableOuterSpacing: boolean;
  children: ReactNode;
}) {
  return (
    <MessageOuterSpacingContext.Provider value={disableOuterSpacing}>
      {children}
    </MessageOuterSpacingContext.Provider>
  );
}

function useDisableOuterSpacing(disableOuterSpacing: boolean | undefined) {
  const contextValue = useContext(MessageOuterSpacingContext);
  return disableOuterSpacing ?? contextValue;
}

const ThemedMicVocal = withUnistyles(MicVocal);
const ThemedFileSymlinkIcon = withUnistyles(FileSymlink);
const ThemedTriangleAlertIcon = withUnistyles(TriangleAlertIcon);
const ThemedChevronRightIcon = withUnistyles(ChevronRight);
const ThemedChevronDownIcon = withUnistyles(ChevronDown);
const ThemedNotificationInfo = withUnistyles(Info);
const ThemedNotificationWarning = withUnistyles(TriangleAlertIcon);
const ThemedNotificationError = withUnistyles(XCircle);

const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});
const mutedForegroundColorMapping = (theme: Theme) => ({
  color: theme.colors.mutedForeground,
});
const destructiveColorMapping = (theme: Theme) => ({ color: theme.colors.destructive });
const infoColorMapping = (theme: Theme) => ({ color: theme.colors.palette.blue[300] });
const warningColorMapping = (theme: Theme) => ({ color: theme.colors.palette.amber[500] });
const SCROLL_EDGE_EPSILON = 0.5;

// Font size for stream metadata (timestamps, durations, live elapsed timer).
// Lives between theme.fontSize.sm (12) and theme.fontSize.base (14); no token.
export const STREAM_METADATA_FONT_SIZE = 13;
type ScrollAxis = "x" | "y";

function getWheelEventElementTarget(event: WheelEvent, fallback: HTMLElement): HTMLElement {
  const { target } = event;
  if (target instanceof HTMLElement) {
    return target;
  }
  if (target instanceof Node && target.parentElement) {
    return target.parentElement;
  }
  return fallback;
}

function canElementScrollInDirection(
  element: HTMLElement,
  axis: ScrollAxis,
  delta: number,
): boolean {
  if (delta === 0) {
    return false;
  }

  const computedStyle = window.getComputedStyle(element);
  const overflow = axis === "x" ? computedStyle.overflowX : computedStyle.overflowY;
  const isScrollableOverflow =
    overflow === "auto" || overflow === "scroll" || overflow === "overlay";
  if (!isScrollableOverflow) {
    return false;
  }

  const scrollPosition = axis === "x" ? element.scrollLeft : element.scrollTop;
  const scrollSize =
    axis === "x"
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight;
  if (scrollSize <= SCROLL_EDGE_EPSILON) {
    return false;
  }

  if (delta > 0) {
    return scrollPosition < scrollSize - SCROLL_EDGE_EPSILON;
  }
  return scrollPosition > SCROLL_EDGE_EPSILON;
}

function canScrollInsideDetailFromTarget(
  detailRoot: HTMLElement,
  startElement: HTMLElement,
  axis: ScrollAxis,
  delta: number,
): boolean {
  if (delta === 0) {
    return false;
  }

  let current: HTMLElement | null = startElement;
  while (current) {
    if (canElementScrollInDirection(current, axis, delta)) {
      return true;
    }
    if (current === detailRoot) {
      break;
    }
    current = current.parentElement;
  }
  return false;
}

function shouldStopDetailWheelPropagation(detailRoot: HTMLElement, event: WheelEvent): boolean {
  const startElement = getWheelEventElementTarget(event, detailRoot);
  const verticalDelta = event.deltaY;
  let horizontalDelta: number;
  if (event.deltaX !== 0) horizontalDelta = event.deltaX;
  else if (event.shiftKey) horizontalDelta = event.deltaY;
  else horizontalDelta = 0;

  const hasVerticalIntent = Math.abs(verticalDelta) > SCROLL_EDGE_EPSILON;
  const hasHorizontalIntent = Math.abs(horizontalDelta) > SCROLL_EDGE_EPSILON;
  if (!hasVerticalIntent && !hasHorizontalIntent) {
    return false;
  }

  const canScrollVertically = hasVerticalIntent
    ? canScrollInsideDetailFromTarget(detailRoot, startElement, "y", verticalDelta)
    : false;
  const canScrollHorizontally = hasHorizontalIntent
    ? canScrollInsideDetailFromTarget(detailRoot, startElement, "x", horizontalDelta)
    : false;

  if (hasVerticalIntent && hasHorizontalIntent) {
    const isVerticalDominant = Math.abs(verticalDelta) >= Math.abs(horizontalDelta);
    return isVerticalDominant
      ? canScrollVertically || canScrollHorizontally
      : canScrollHorizontally || canScrollVertically;
  }

  if (hasVerticalIntent) {
    return canScrollVertically;
  }
  return canScrollHorizontally;
}

/**
 * The trace style hangs every node off one vertical rail. Tool rows get their marker from the
 * badge's icon slot; prose and user messages have no such slot, so they indent by this much and
 * draw the rail themselves. Both land on the same column — see the spec.
 */
const TRANSCRIPT_MARKER_COLUMN_WIDTH = 19;
const TRANSCRIPT_DOT_SIZE = 6;

/**
 * The marker hangs off a zero-size anchor placed as the node's first in-flow child, so Yoga
 * resolves every ancestor's padding for us and the offsets below only have to describe the
 * content itself. Positioning from the node box instead meant re-deriving each spacing variant's
 * padding by hand, and a variant nobody updated left its dot floating.
 */
const transcriptDotAnchor = {
  width: 0,
  height: 0,
  alignSelf: "flex-start" as const,
};

/**
 * Centres the marker on the first line of the content rather than on the node box, so it reads
 * as belonging to that line. `leadIn` is whatever the first line adds above itself — a heading's
 * top margin, a bubble's padding.
 */
function transcriptDotTop(lineHeight: number, leadIn: number): number {
  return leadIn + Math.round((lineHeight - TRANSCRIPT_DOT_SIZE) / 2);
}

/** The anchor sits at the content edge, so the dot reaches back across the marker column. */
const TRANSCRIPT_DOT_LEFT = -(TRANSCRIPT_MARKER_COLUMN_WIDTH + TRANSCRIPT_DOT_SIZE / 2);

function transcriptDotBase(theme: Theme) {
  return {
    position: "absolute" as const,
    left: TRANSCRIPT_DOT_LEFT,
    width: TRANSCRIPT_DOT_SIZE,
    height: TRANSCRIPT_DOT_SIZE,
    borderRadius: TRANSCRIPT_DOT_SIZE / 2,
    backgroundColor: theme.colors.foregroundMuted,
  };
}

/** Which style governs the first rendered line of a Markdown message. */
type MarkdownLeadingKind =
  | "body"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6";

// Stylesheets below call markdownLeadingLine while the module loads, so this table must be
// declared above them.
const MARKDOWN_LEADING_STYLE = {
  body: "paragraph",
  heading1: "h1",
  heading2: "h2",
  heading3: "h3",
  heading4: "h4",
  heading5: "h5",
  heading6: "h6",
} as const satisfies Record<MarkdownLeadingKind, keyof MarkdownStyle>;

/**
 * The first line's height and top margin, read from the shared Markdown renderer's own styles. A
 * copied table drifted when the renderer changed and left heading-led dots floating.
 */
function markdownLeadingLine(
  theme: Theme,
  kind: MarkdownLeadingKind,
): { lineHeight: number; marginTop: number } {
  const style = createMarkdownStyles(theme, { blockGap: 0 }).markdownStyle[
    MARKDOWN_LEADING_STYLE[kind]
  ];
  if (style?.lineHeight === undefined) {
    throw new Error(`Markdown ${kind} style has no line height`);
  }
  return { lineHeight: style.lineHeight, marginTop: style.marginTop ?? 0 };
}

function transcriptMarkdownDot(theme: Theme, kind: MarkdownLeadingKind) {
  const { lineHeight, marginTop } = markdownLeadingLine(theme, kind);
  return { ...transcriptDotBase(theme), top: transcriptDotTop(lineHeight, marginTop) };
}

const userMessageStylesheet = StyleSheet.create((theme) => ({
  container: {
    flexDirection: "row",
    justifyContent: "flex-end",
    ...(isWeb ? { userSelect: "text" as const } : {}),
  },
  content: {
    alignItems: "flex-end",
    maxWidth: "100%",
    cursor: "auto",
  },
  containerSpacing: {
    marginBottom: theme.spacing[1],
  },
  containerFirstInGroup: {
    marginTop: theme.spacing[4],
  },
  containerLastInGroup: {
    marginBottom: theme.spacing[4],
  },
  bubble: {
    backgroundColor: theme.colors.surface3,
    borderRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[4],
    minWidth: 0,
    maxWidth: "100%",
    flexShrink: 1,
  },
  // Measures the room a bubble's attachment line may take, which the bubble itself cannot say
  // because it hugs the line.
  attachmentLineRuler: {
    position: "absolute",
    left: theme.spacing[4],
    right: theme.spacing[4],
    height: 0,
  },
  // Trace puts the user message on the same left edge as every other node, so the bubble flips
  // from a right-aligned fill to a full-width outline. Three changes at once: alignment, fill,
  // and width — which is why the style is opt-in.
  containerTrace: {
    justifyContent: "flex-start",
    paddingLeft: TRANSCRIPT_MARKER_COLUMN_WIDTH,
  },
  // Margins become padding for the same reason the badge's do — see containerSpacingTrace.
  containerSpacingTrace: {
    marginBottom: 0,
    paddingBottom: theme.spacing[1],
  },
  containerFirstInGroupTrace: {
    marginTop: 0,
    paddingTop: theme.spacing[4],
  },
  containerLastInGroupTrace: {
    marginBottom: 0,
    paddingBottom: theme.spacing[4],
  },
  nodeDotAnchorTrace: transcriptDotAnchor,
  // The anchor sits at the container's content edge; the bubble's border and padding are the
  // only thing between it and the first line.
  nodeDotTrace: {
    ...transcriptDotBase(theme),
    top: transcriptDotTop(markdownLeadingLine(theme, "body").lineHeight, theme.spacing[4] + 1),
  },
  contentTrace: {
    alignItems: "stretch",
    width: "100%",
  },
  bubbleTrace: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.md,
    borderTopRightRadius: theme.borderRadius.md,
    width: "100%",
  },
  text: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.content,
    ...(isWeb
      ? {
          lineHeight: Math.round(theme.fontSize.content * 1.4),
          overflowWrap: "anywhere" as const,
        }
      : {}),
  },
  attachmentPreviewContainer: {
    flexDirection: "row",
  },
  imagePreviewSpacing: {
    marginBottom: theme.spacing[2],
  },
  copyButton: {
    alignSelf: "center",
    padding: theme.spacing[1],
    paddingTop: theme.spacing[1],
    marginTop: 0,
    marginRight: -theme.spacing[1],
  },
  trailingRow: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    height: 24,
    gap: theme.spacing[2],
    marginTop: theme.spacing[2],
  },
  trailingRowHidden: {
    opacity: 0,
  },
  trailingRowVisible: {
    opacity: 1,
  },
  timestampText: {
    color: theme.colors.foregroundMuted,
    fontSize: STREAM_METADATA_FONT_SIZE,
  },
}));

interface UserMessageAttachmentsProps {
  images: UserMessageImageAttachment[];
  attachments: AgentAttachment[];
  hasText: boolean;
  client?: DaemonClient | null;
  serverId?: string;
  room: MeasuredWidthReader;
}

/** What a user message carries: one line of chips, or a summary when they would not fit. */
function UserMessageAttachments({
  images,
  attachments,
  hasText,
  client,
  serverId,
  room,
}: UserMessageAttachmentsProps) {
  const style = useAttachmentPreviewStyle(hasText);
  if (images.length === 0 && attachments.length === 0) {
    return null;
  }
  return (
    <View style={style}>
      <CompactMessageAttachments
        images={images}
        attachments={attachments}
        client={client}
        serverId={serverId}
        room={room}
      />
    </View>
  );
}

function useAttachmentPreviewStyle(hasText: boolean) {
  return useMemo(
    () => [
      userMessageStylesheet.attachmentPreviewContainer,
      hasText ? userMessageStylesheet.imagePreviewSpacing : undefined,
    ],
    [hasText],
  );
}

/** A prompt as it was written, with the chat's file, command and skill pills. */
function PromptBody({ source }: { source: string }) {
  const prompt = usePromptLanguage();
  return <PromptText source={source} prompt={prompt} style={userMessageStylesheet.text} />;
}

/** A person's prompt shows pills. A notification from another agent shows as plain text. */
function UserMessageText({ text, isFromAgent }: { text: string; isFromAgent: boolean }) {
  if (!isFromAgent) {
    return <PromptBody source={text} />;
  }
  return (
    <AppearanceText selectable style={userMessageStylesheet.text} dataSet={MESSAGE_TEXT_DATASET}>
      {text}
    </AppearanceText>
  );
}

const EMPTY_USER_IMAGES: UserMessageImageAttachment[] = [];
const EMPTY_USER_ATTACHMENTS: AgentAttachment[] = [];

function getUserMessageContainerStyle(
  disableOuterSpacing: boolean,
  isFirstInGroup: boolean,
  isLastInGroup: boolean,
  isTraceTranscript: boolean,
): StyleProp<ViewStyle> {
  const base = [
    userMessageStylesheet.container,
    isTraceTranscript && userMessageStylesheet.containerTrace,
  ];
  if (disableOuterSpacing) {
    return base;
  }
  return [
    base,
    isFirstInGroup ? userMessageStylesheet.containerFirstInGroup : null,
    isLastInGroup ? userMessageStylesheet.containerLastInGroup : null,
    !isFirstInGroup || !isLastInGroup ? userMessageStylesheet.containerSpacing : null,
    isTraceTranscript && isFirstInGroup ? userMessageStylesheet.containerFirstInGroupTrace : null,
    isTraceTranscript && isLastInGroup ? userMessageStylesheet.containerLastInGroupTrace : null,
    isTraceTranscript && (!isFirstInGroup || !isLastInGroup)
      ? userMessageStylesheet.containerSpacingTrace
      : null,
  ];
}

function canRewindUserMessage(
  capabilities: AgentCapabilityFlags | undefined,
  messageId: string | undefined,
  hasContent: boolean,
): capabilities is AgentCapabilityFlags {
  return hasRewindCapabilities(capabilities) && isRewindableMessage(messageId, hasContent);
}

function UserMessageBody({
  itemId,
  sender,
  author,
  serverId,
  agentId,
  messageId,
  message,
  images,
  attachments,
  timestamp,
  capabilities,
  client,
  isFirstInGroup,
  isLastInGroup,
  isPending,
  disableOuterSpacing,
  attachmentRoom,
  attachmentRulerRef,
}: Omit<
  UserMessageProps,
  "author" | "images" | "attachments" | "isFirstInGroup" | "isLastInGroup" | "isPending"
> & {
  author: ResolvedAuthor | null;
  images: UserMessageImageAttachment[];
  attachments: AgentAttachment[];
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  isPending: boolean;
  attachmentRoom: MeasuredWidth | null;
  attachmentRulerRef: React.RefObject<View | null> | null;
}) {
  const revealsWithoutHover = useRevealsWithoutHover();
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const resolvedDisableOuterSpacing = useDisableOuterSpacing(disableOuterSpacing);
  const hasText = message.trim().length > 0;
  const hasAttachments = attachmentRoom !== null;
  const hasContent = hasText || hasAttachments;
  const showTrailingRow = !isPending && hasContent && (revealsWithoutHover || isHovered);
  const showRewind = canRewindUserMessage(capabilities, messageId, hasContent);
  const formattedTimestamp = useMemo(
    () => formatMessageTimestamp(new Date(timestamp)),
    [timestamp],
  );

  const handlePointerEnter = useCallback(() => setIsHovered(true), []);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const getMessageContent = useCallback(() => message, [message]);

  const isTraceTranscript = useAppSettings().settings.chatTranscriptStyle === "trace";
  const containerStyle = useMemo(
    () =>
      getUserMessageContainerStyle(
        resolvedDisableOuterSpacing,
        isFirstInGroup,
        isLastInGroup,
        isTraceTranscript,
      ),
    [resolvedDisableOuterSpacing, isFirstInGroup, isLastInGroup, isTraceTranscript],
  );
  const contentStyle = useMemo(
    () => [
      userMessageStylesheet.content,
      isTraceTranscript ? userMessageStylesheet.contentTrace : null,
    ],
    [isTraceTranscript],
  );
  const bubbleStyle = useMemo(
    () => [
      userMessageStylesheet.bubble,
      isTraceTranscript ? userMessageStylesheet.bubbleTrace : null,
    ],
    [isTraceTranscript],
  );
  const trailingRowStyle = useMemo(
    () => [
      userMessageStylesheet.trailingRow,
      showTrailingRow
        ? userMessageStylesheet.trailingRowVisible
        : userMessageStylesheet.trailingRowHidden,
    ],
    [showTrailingRow],
  );

  return (
    <View style={containerStyle} testID="user-message" aria-busy={isPending}>
      {isTraceTranscript ? (
        <View style={userMessageStylesheet.nodeDotAnchorTrace}>
          <View style={userMessageStylesheet.nodeDotTrace} testID="transcript-node-dot" />
        </View>
      ) : null}
      <View
        style={contentStyle}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
      >
        {sender ? <MessageSender sender={sender} serverId={serverId} /> : null}
        <MessageAuthor serverId={serverId} author={author} />
        <View style={bubbleStyle} testID="user-message-bubble">
          <MessagePreview itemId={itemId} text={message} hasAttachments={hasAttachments}>
            {attachmentRoom ? (
              <UserMessageAttachments
                images={images}
                attachments={attachments}
                hasText={hasText}
                client={client}
                serverId={serverId}
                room={attachmentRoom}
              />
            ) : null}
            {hasText ? <UserMessageText text={message} isFromAgent={Boolean(sender)} /> : null}
          </MessagePreview>
        </View>
        <View
          style={trailingRowStyle}
          pointerEvents={showTrailingRow ? "auto" : "none"}
          testID="user-message-trailing-row"
        >
          <Text style={userMessageStylesheet.timestampText} testID="user-message-timestamp">
            {formattedTimestamp}
          </Text>
          {showRewind ? (
            <UserMessageRewindMenu
              serverId={serverId}
              agentId={agentId}
              messageId={messageId}
              client={client}
              images={images}
              attachments={attachments}
              capabilities={capabilities}
              rewoundText={message}
            />
          ) : null}
          {hasText ? (
            <TurnCopyButton
              getContent={getMessageContent}
              containerStyle={userMessageStylesheet.copyButton}
              accessibilityLabel={t("message.actions.copyMessage")}
            />
          ) : null}
        </View>
      </View>
      {attachmentRoom && attachmentRulerRef ? (
        <View
          ref={attachmentRulerRef}
          testID="user-message-attachment-ruler"
          style={userMessageStylesheet.attachmentLineRuler}
          onLayout={attachmentRoom.onLayout}
          pointerEvents="none"
        />
      ) : null}
    </View>
  );
}

type ResolvedUserMessageProps = Omit<
  UserMessageProps,
  "author" | "images" | "attachments" | "isFirstInGroup" | "isLastInGroup" | "isPending"
> & {
  author: ResolvedAuthor | null;
  images: UserMessageImageAttachment[];
  attachments: AgentAttachment[];
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  isPending: boolean;
};

/** Measures the message row width only when the user message carries images or attachments. */
function UserMessageWithAttachments(props: ResolvedUserMessageProps) {
  const attachmentRulerRef = useRef<View>(null);
  const attachmentRoom = useMeasuredWidth(attachmentRulerRef);
  return (
    <UserMessageBody
      {...props}
      attachmentRoom={attachmentRoom}
      attachmentRulerRef={attachmentRulerRef}
    />
  );
}

export const UserMessage = memo(function UserMessage({
  author = null,
  images = EMPTY_USER_IMAGES,
  attachments = EMPTY_USER_ATTACHMENTS,
  isFirstInGroup = true,
  isLastInGroup = true,
  isPending = false,
  ...rest
}: UserMessageProps) {
  const hasAttachments = images.length > 0 || attachments.length > 0;
  if (hasAttachments) {
    return (
      <UserMessageWithAttachments
        {...rest}
        author={author}
        images={images}
        attachments={attachments}
        isFirstInGroup={isFirstInGroup}
        isLastInGroup={isLastInGroup}
        isPending={isPending}
      />
    );
  }
  return (
    <UserMessageBody
      {...rest}
      author={author}
      images={images}
      attachments={attachments}
      isFirstInGroup={isFirstInGroup}
      isLastInGroup={isLastInGroup}
      isPending={isPending}
      attachmentRoom={null}
      attachmentRulerRef={null}
    />
  );
});

interface AssistantTurnFooterProps {
  getContent?: () => string;
  completedAt?: Date;
  durationMs?: number | null;
  onFork?: (target: AssistantForkTarget) => Promise<void> | void;
  /** What the provider reported about the turn. Without any, the footer has no stats button. */
  metrics?: AgentMetric[];
}

const assistantTurnFooterStylesheet = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    minWidth: 0,
    minHeight: 24,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
  },
  actions: {
    height: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  copyButton: {
    alignSelf: "center",
    padding: theme.spacing[1],
    paddingTop: theme.spacing[1],
    marginTop: 0,
    marginLeft: -theme.spacing[1],
  },
  labelButton: {
    flex: 1,
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },
  label: {
    width: "100%",
    flexShrink: 0,
    color: theme.colors.foregroundMuted,
    fontSize: STREAM_METADATA_FONT_SIZE,
    // React Native Web preserves trailing spaces at line wraps by default.
    ...(isWeb ? { whiteSpace: "normal" } : {}),
  },
  overlappingLabel: {
    marginLeft: "-100%",
  },
  hiddenLabel: {
    opacity: 0,
  },
}));

const TIMESTAMP_REVEAL_MS = 3000;

/**
 * Footer rendered next to the copy button at the end of an assistant turn.
 * Shows the turn duration and swaps to the end timestamp when both are known.
 * A turn without a visible start shows its end timestamp directly.
 */
export const AssistantTurnFooter = memo(function AssistantTurnFooter({
  getContent,
  completedAt,
  durationMs,
  onFork,
  metrics,
}: AssistantTurnFooterProps) {
  const { t } = useTranslation();
  const { finePointer } = usePointerCapabilities();
  const [hovered, setHovered] = useState(false);
  const [pressedReveal, setPressedReveal] = useState(false);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (revealTimerRef.current) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, []);

  const durationLabel = useMemo(
    () =>
      durationMs !== undefined && durationMs !== null ? getTurnDurationLabel(durationMs, t) : "",
    [durationMs, t],
  );
  const timestampLabel = useMemo(
    () => (completedAt ? formatMessageTimestamp(completedAt) : ""),
    [completedAt],
  );

  const primaryLabel = durationLabel || timestampLabel;
  const canSwap = Boolean(durationLabel && timestampLabel);
  const showTimestamp = canSwap && (finePointer ? hovered : pressedReveal);

  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(() => {
    if (finePointer || !canSwap) return;
    if (revealTimerRef.current) {
      clearTimeout(revealTimerRef.current);
    }
    setPressedReveal((prev) => !prev);
    revealTimerRef.current = setTimeout(() => {
      setPressedReveal(false);
      revealTimerRef.current = null;
    }, TIMESTAMP_REVEAL_MS);
  }, [canSwap, finePointer]);
  const handleFork = useCallback(
    (target: AssistantForkTarget) => {
      return onFork?.(target);
    },
    [onFork],
  );
  const canFork = Boolean(onFork);
  const hasMetrics = metrics !== undefined && metrics.length > 0;

  return (
    <View style={assistantTurnFooterStylesheet.container}>
      {getContent || canFork || hasMetrics ? (
        <View style={assistantTurnFooterStylesheet.actions}>
          {getContent ? (
            <TurnCopyButton
              getContent={getContent}
              containerStyle={assistantTurnFooterStylesheet.copyButton}
            />
          ) : null}
          {canFork ? <AssistantForkMenu onFork={handleFork} /> : null}
          {hasMetrics ? <TurnMetricsButton metrics={metrics} /> : null}
        </View>
      ) : null}
      {primaryLabel ? (
        <Pressable
          style={assistantTurnFooterStylesheet.labelButton}
          onPress={handlePress}
          onHoverIn={handleHoverIn}
          onHoverOut={handleHoverOut}
          accessibilityRole={canSwap ? "button" : undefined}
          accessibilityLabel={canSwap ? `${durationLabel}, ended ${timestampLabel}` : primaryLabel}
        >
          {/* Both labels participate in layout at the available width. Overlapping their
              columns reserves the taller wrapped height without measuring text or characters. */}
          <Text
            testID={!showTimestamp ? "turn-footer-timing-label" : undefined}
            aria-hidden={showTimestamp}
            style={[
              assistantTurnFooterStylesheet.label,
              showTimestamp && assistantTurnFooterStylesheet.hiddenLabel,
            ]}
          >
            {primaryLabel}
          </Text>
          {canSwap ? (
            <Text
              testID={showTimestamp ? "turn-footer-timing-label" : undefined}
              aria-hidden={!showTimestamp}
              style={[
                assistantTurnFooterStylesheet.label,
                assistantTurnFooterStylesheet.overlappingLabel,
                !showTimestamp && assistantTurnFooterStylesheet.hiddenLabel,
              ]}
            >
              {timestampLabel}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
});

interface LiveElapsedProps {
  startedAt: Date;
  active?: boolean;
  style?: StyleProp<TextStyle>;
  testID?: string;
}

/**
 * Ticks every second to render an elapsed duration. Isolated from parents so
 * only this component re-renders on each tick.
 */
export const LiveElapsed = memo(function LiveElapsed({
  startedAt,
  active = true,
  style,
  testID,
}: LiveElapsedProps) {
  const startedAtMs = startedAt.getTime();
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - startedAtMs));
  const visibleElapsedMs = active ? Math.max(0, Date.now() - startedAtMs) : elapsedMs;

  useEffect(() => {
    if (!active) {
      return;
    }
    setElapsedMs(Math.max(0, Date.now() - startedAtMs));
    const handle = setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAtMs));
    }, 1000);
    return () => clearInterval(handle);
  }, [active, startedAtMs]);

  return (
    <Text style={style} testID={testID}>
      {formatDuration(visibleElapsedMs)}
    </Text>
  );
});

interface AssistantMessageProps {
  renderFullContent?: boolean;
  occurrenceKey: string;
  message: string;
  timestamp: number;
  workspaceRoot?: string;
  serverId?: string;
  client?: DaemonClient | null;
  spacing?: "default" | "compactTop" | "compactBottom" | "compactBoth";
  phase: MarkdownPhase;
}

export const assistantMessageStylesheet = StyleSheet.create((theme) => ({
  container: {
    paddingVertical: theme.spacing[3],
    ...(isWeb ? { userSelect: "text" as const } : {}),
  },
  // Trace indents prose by the marker column so the rail has a lane of its own, instead of
  // running through the text. TRANSCRIPT_MARKER_COLUMN_WIDTH is asserted against the tool rows'
  // rail position in chat-trace-style.spec.ts, so drift fails the suite rather than the eye.
  containerTrace: {
    paddingLeft: TRANSCRIPT_MARKER_COLUMN_WIDTH,
  },
  nodeDotAnchorTrace: transcriptDotAnchor,
  // One entry per style that can govern the node's first line.
  nodeDotTraceBody: transcriptMarkdownDot(theme, "body"),
  nodeDotTraceHeading1: transcriptMarkdownDot(theme, "heading1"),
  nodeDotTraceHeading2: transcriptMarkdownDot(theme, "heading2"),
  nodeDotTraceHeading3: transcriptMarkdownDot(theme, "heading3"),
  nodeDotTraceHeading4: transcriptMarkdownDot(theme, "heading4"),
  nodeDotTraceHeading5: transcriptMarkdownDot(theme, "heading5"),
  nodeDotTraceHeading6: transcriptMarkdownDot(theme, "heading6"),
  containerCompactTop: {
    paddingTop: 0,
  },
  containerCompactBottom: {
    paddingBottom: 0,
  },
  cappedNotice: {
    marginTop: theme.spacing[3],
    fontFamily: theme.fontFamily.ui,
    fontSize: theme.fontSize.base,
    fontStyle: "italic",
    color: theme.colors.foregroundMuted,
  },
  imageFrame: {
    width: "100%",
    minHeight: 160,
    marginHorizontal: -theme.spacing[1],
  },
  imageSurface: {
    width: "100%",
    overflow: "hidden",
    position: "relative",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  imageLoadingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  imageState: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[6],
    gap: theme.spacing[2],
  },
  imageErrorText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));

const ATX_HEADING = /^(#{1,6})\s/;

function markdownLeadingKind(block: string): MarkdownLeadingKind {
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = ATX_HEADING.exec(trimmed);
    return match ? (`heading${match[1].length}` as MarkdownLeadingKind) : "body";
  }
  return "body";
}

const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

function markdownBlockIsRuleOnly(block: string): boolean {
  let sawRule = false;
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!THEMATIC_BREAK.test(line)) return false;
    sawRule = true;
  }
  return sawRule;
}

/** Which marker style a prose node uses is decided by the style its first line renders with. */
const ASSISTANT_NODE_DOT_STYLE: Record<
  MarkdownLeadingKind,
  (typeof assistantMessageStylesheet)["nodeDotTraceBody"]
> = {
  body: assistantMessageStylesheet.nodeDotTraceBody,
  heading1: assistantMessageStylesheet.nodeDotTraceHeading1,
  heading2: assistantMessageStylesheet.nodeDotTraceHeading2,
  heading3: assistantMessageStylesheet.nodeDotTraceHeading3,
  heading4: assistantMessageStylesheet.nodeDotTraceHeading4,
  heading5: assistantMessageStylesheet.nodeDotTraceHeading5,
  heading6: assistantMessageStylesheet.nodeDotTraceHeading6,
};
const turnCopyButtonStylesheet = StyleSheet.create((theme) => ({
  container: {
    alignSelf: "flex-start",
    padding: theme.spacing[2],
    paddingTop: 0,
    marginTop: theme.spacing[2],
  },
  iconColor: {
    color: theme.colors.foregroundMuted,
  },
  iconHoveredColor: {
    color: theme.colors.foreground,
  },
}));

function writeTurnToClipboard(content: string): Promise<void> {
  return writeMarkdownToRichClipboard(content, getDefaultMarkdownClipboardEnvironment());
}

interface TurnCopyButtonProps {
  getContent: () => string;
  containerStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  copiedAccessibilityLabel?: string;
}

export const TurnCopyButton = memo(function TurnCopyButton({
  getContent,
  containerStyle,
  accessibilityLabel,
  copiedAccessibilityLabel,
}: TurnCopyButtonProps) {
  const { t } = useTranslation();
  // A turn also goes across as rich markdown, so it writes the clipboard itself.
  const { copied, copy } = useCopyFeedback({ getContent, write: writeTurnToClipboard });

  const pressableStyle = useMemo(
    () => [turnCopyButtonStylesheet.container, containerStyle],
    [containerStyle],
  );

  return (
    <Pressable
      onPress={copy}
      style={pressableStyle}
      accessibilityRole="button"
      accessibilityLabel={
        copied
          ? (copiedAccessibilityLabel ?? t("message.actions.copied"))
          : (accessibilityLabel ?? t("message.actions.copyTurn"))
      }
    >
      {({ hovered }) => {
        const iconColor = hovered
          ? turnCopyButtonStylesheet.iconHoveredColor.color
          : turnCopyButtonStylesheet.iconColor.color;
        return copied ? (
          <Check size={ICON_SIZE.sm} color={iconColor} />
        ) : (
          <Copy size={ICON_SIZE.sm} color={iconColor} />
        );
      }}
    </Pressable>
  );
});

const expandableBadgeStylesheet = StyleSheet.create((theme) => ({
  container: {
    marginHorizontal: -13,
  },
  // Every node marker is the same 6px circle, so the left edge stays straight no matter which
  // tool the row is for. Colour carries the status the glyph used to spend its width on.
  statusDotSlot: {
    marginLeft: 2,
    alignItems: "center",
    justifyContent: "center",
    width: 6,
    alignSelf: "stretch",
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotComplete: {
    backgroundColor: theme.colors.success,
  },
  statusDotFailed: {
    backgroundColor: theme.colors.destructive,
  },
  statusDotActive: {
    backgroundColor: theme.colors.foregroundMuted,
  },
  containerSpacing: {
    marginBottom: theme.spacing[1],
  },
  containerLastInSequence: {
    marginBottom: theme.spacing[4],
  },
  // Trace pays for its spacing with padding instead of margin. A margin sits outside the node,
  // so a rail drawn inside the node cannot reach across it and the column breaks between rows.
  // As padding, the node owns the gap and adjacent rails meet with nothing to bridge.
  containerSpacingTrace: {
    paddingBottom: theme.spacing[1],
  },
  containerLastInSequenceTrace: {
    paddingBottom: theme.spacing[4],
  },
  pressable: {
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: "transparent",
    overflow: "hidden",
  },
  pressablePressed: {
    opacity: 0.9,
  },
  disclosureButton: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    flexDirection: "row",
    alignItems: "center",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  labelRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  // The secondary label gives up its width first. The cap leaves it room beside a very long
  // qualifier.
  qualifier: {
    flexShrink: 0,
    maxWidth: "50%",
    paddingStart: theme.spacing[2],
  },
  iconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginRight: theme.spacing[1],
    backgroundColor: "transparent",
  },
  label: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    flexShrink: 0,
  },
  labelShrinkable: {
    flexShrink: 1,
    minWidth: 0,
  },
  labelActive: {
    color: theme.colors.foreground,
  },
  labelLoading: {
    color: theme.colors.foreground,
    opacity: 0.72,
  },
  // Shared by the secondary label and the qualifier.
  secondaryText: {
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  secondaryLabel: {
    marginLeft: theme.spacing[2],
  },
  secondaryTextActive: {
    color: theme.colors.foreground,
  },
  openFileButton: {
    marginRight: theme.spacing[2],
    marginLeft: theme.spacing[1],
    padding: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
    flexShrink: 0,
  },
  openFileButtonPlaceholderIcon: {
    width: 14,
    height: 14,
  },
  // The card would otherwise start left of the rail and paint over it. Indent it to the same
  // column every other node's content uses.
  detailWrapperTrace: {
    marginLeft: 13 + TRANSCRIPT_MARKER_COLUMN_WIDTH,
    borderRadius: theme.borderRadius.md,
    borderTopWidth: theme.borderWidth[1],
  },
  detailWrapper: {
    borderBottomLeftRadius: theme.borderRadius.lg,
    borderBottomRightRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderTopWidth: 0,
    borderColor: theme.colors.border,
    padding: 0,
    gap: 0,
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
    ...(isWeb ? { cursor: "auto" as const, userSelect: "text" as const } : {}),
  },
  // A clamped preview is a click target, so it points like one. Expanded, the same box goes back
  // to `cursor: auto` because it is content by then.
  detailWrapperPreview: isWeb ? { cursor: "pointer" as const } : {},
  pressableExpanded: {
    backgroundColor: theme.colors.surfaceHover,
  },
  pressableExpandedAttached: {
    borderColor: theme.colors.border,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  // Details that do not sit in a card leave the header as a lone highlighted pill.
  pressableExpandedDetached: {
    borderRadius: theme.borderRadius.full,
  },
  detailWrapperBorderless: {
    borderWidth: 0,
  },
}));

export const AssistantMessage = memo(function AssistantMessage({
  renderFullContent = false,
  occurrenceKey,
  message,
  timestamp,
  workspaceRoot,
  serverId,
  client,
  spacing = "default",
  phase,
}: AssistantMessageProps) {
  const { t } = useTranslation();
  const renderedMessage = useMemo(
    () =>
      renderFullContent ? { text: message, capped: false } : capAssistantMessageForRender(message),
    [message, renderFullContent],
  );
  const revealedText = useRevealedText(renderedMessage.text, phase);
  const revealedMessage = renderFullContent ? renderedMessage.text : revealedText;
  const fullMessageByteLength = useMemo(
    () => (renderedMessage.capped && phase === "complete" ? getUtf8ByteLength(message) : null),
    [message, phase, renderedMessage.capped],
  );

  const isTraceTranscript = useAppSettings().settings.chatTranscriptStyle === "trace";
  const assistantContainerStyle = useMemo(
    () => [
      assistantMessageStylesheet.container,
      isTraceTranscript && assistantMessageStylesheet.containerTrace,
      (spacing === "compactTop" || spacing === "compactBoth") &&
        assistantMessageStylesheet.containerCompactTop,
      (spacing === "compactBottom" || spacing === "compactBoth") &&
        assistantMessageStylesheet.containerCompactBottom,
    ],
    [spacing, isTraceTranscript],
  );
  const assistantNodeDotStyle = ASSISTANT_NODE_DOT_STYLE[markdownLeadingKind(revealedMessage)];
  const showsTraceNodeDot = isTraceTranscript && !markdownBlockIsRuleOnly(revealedMessage);
  const revealDataSet = useMemo(
    () =>
      isRenderProfileEnabled()
        ? {
            ...MESSAGE_TEXT_DATASET,
            revealKey: occurrenceKey,
            revealLength: String(revealedMessage.length),
          }
        : MESSAGE_TEXT_DATASET,
    [occurrenceKey, revealedMessage.length],
  );

  const measureMessage = useStableEvent((event: import("react-native").LayoutChangeEvent) => {
    setAssistantMessageHeight({ markdown: revealedMessage, ...event.nativeEvent.layout });
  });
  return (
    <View
      testID="assistant-message"
      dataSet={revealDataSet}
      style={assistantContainerStyle}
      onLayout={measureMessage}
    >
      {showsTraceNodeDot ? (
        <View style={assistantMessageStylesheet.nodeDotAnchorTrace}>
          <View style={assistantNodeDotStyle} testID="transcript-node-dot" />
        </View>
      ) : null}
      <MarkdownRenderer
        text={revealedMessage}
        agentCommands
        streaming={phase !== "complete" || revealedMessage.length < renderedMessage.text.length}
        client={client}
        workspaceRoot={workspaceRoot}
        serverId={serverId}
        occurrenceKey={occurrenceKey}
        itemTimestampMs={phase === "complete" ? timestamp : undefined}
      />
      {fullMessageByteLength !== null ? (
        <Text
          testID="assistant-message-capped-notice"
          style={assistantMessageStylesheet.cappedNotice}
        >
          {t("agentStream.messageCapped", { bytes: fullMessageByteLength })}
        </Text>
      ) : null}
    </View>
  );
});

interface SpeakMessageProps {
  message: string;
  timestamp: number;
  disableOuterSpacing?: boolean;
}

const speakMessageStylesheet = StyleSheet.create((theme) => ({
  container: {
    paddingVertical: theme.spacing[3],
  },
  containerSpacing: {
    marginBottom: theme.spacing[4],
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    marginBottom: theme.spacing[2],
  },
  headerLabel: {
    fontFamily: theme.fontFamily.ui,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    color: theme.colors.foregroundMuted,
  },
  text: {
    fontFamily: theme.fontFamily.ui,
    fontSize: theme.fontSize.content,
    lineHeight: Math.round(theme.fontSize.content * 1.4),
    color: theme.colors.foreground,
    ...(isWeb ? { userSelect: "text" as const } : {}),
  },
}));

export const SpeakMessage = memo(function SpeakMessage({
  message,
  timestamp: _timestamp,
  disableOuterSpacing,
}: SpeakMessageProps) {
  const { t } = useTranslation();
  const resolvedDisableOuterSpacing = useDisableOuterSpacing(disableOuterSpacing);
  const containerStyle = useMemo(
    () => [
      speakMessageStylesheet.container,
      !resolvedDisableOuterSpacing && speakMessageStylesheet.containerSpacing,
    ],
    [resolvedDisableOuterSpacing],
  );

  return (
    <View testID="speak-message" style={containerStyle}>
      <View style={speakMessageStylesheet.header}>
        <ThemedMicVocal size={12} uniProps={foregroundMutedColorMapping} />
        <Text style={speakMessageStylesheet.headerLabel}>{t("message.speak.header")}</Text>
      </View>
      <Text selectable style={speakMessageStylesheet.text}>
        {message}
      </Text>
    </View>
  );
});

interface NotificationProps {
  level: "info" | "warning" | "error";
  message: string;
  disableOuterSpacing?: boolean;
}

const notificationStylesheet = StyleSheet.create((theme) => ({
  container: {
    borderRadius: theme.borderRadius.md,
    overflow: "hidden",
  },
  containerSpacing: {
    marginBottom: theme.spacing[1],
  },
  infoBg: {
    backgroundColor: "rgba(147, 197, 253, 0.1)",
  },
  warningBg: {
    backgroundColor: "rgba(245, 158, 11, 0.1)",
  },
  errorBg: {
    backgroundColor: "rgba(239, 68, 68, 0.1)",
  },
  content: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
  },
  iconContainer: {
    flexShrink: 0,
    height: 20,
    justifyContent: "center",
  },
  textContainer: {
    flex: 1,
  },
  messageText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: 20,
  },
}));

export const Notification = memo(function Notification({
  level,
  message,
  disableOuterSpacing,
}: NotificationProps) {
  const resolvedDisableOuterSpacing = useDisableOuterSpacing(disableOuterSpacing);

  const typeConfig = {
    info: {
      bg: notificationStylesheet.infoBg,
      iconColorMapping: infoColorMapping,
      Icon: ThemedNotificationInfo,
    },
    warning: {
      bg: notificationStylesheet.warningBg,
      iconColorMapping: warningColorMapping,
      Icon: ThemedNotificationWarning,
    },
    error: {
      bg: notificationStylesheet.errorBg,
      iconColorMapping: destructiveColorMapping,
      Icon: ThemedNotificationError,
    },
  };

  const config = typeConfig[level];
  const IconComponent = config.Icon;

  const containerStyle = useMemo(
    () => [
      notificationStylesheet.container,
      !resolvedDisableOuterSpacing && notificationStylesheet.containerSpacing,
      config.bg,
    ],
    [resolvedDisableOuterSpacing, config.bg],
  );
  return (
    <View style={containerStyle}>
      <View style={notificationStylesheet.content}>
        <View style={notificationStylesheet.row}>
          <View style={notificationStylesheet.iconContainer}>
            <IconComponent size={16} uniProps={config.iconColorMapping} />
          </View>
          <View style={notificationStylesheet.textContainer}>
            <Text style={notificationStylesheet.messageText} selectable>
              {message}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
});

interface CompactionMarkerProps {
  status: "loading" | "completed";
  trigger?: "auto" | "manual";
  preTokens?: number;
}

const compactionStylesheet = StyleSheet.create((theme) => ({
  container: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    gap: theme.spacing[2],
  },
  line: {
    flex: 1,
    height: 1,
    backgroundColor: theme.colors.border,
  },
  label: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  text: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
}));

export const CompactionMarker = memo(function CompactionMarker({
  status,
  trigger,
  preTokens,
}: CompactionMarkerProps) {
  const label = getCompactionMarkerLabel({ status, trigger, preTokens });

  return (
    <View style={compactionStylesheet.container}>
      <View style={compactionStylesheet.line} />
      <View style={compactionStylesheet.label}>
        {status === "loading" ? (
          <LoadingSpinner size="small" color="#a1a1aa" />
        ) : (
          <Scissors size={12} color="#a1a1aa" />
        )}
        <Text style={compactionStylesheet.text}>{label}</Text>
      </View>
      <View style={compactionStylesheet.line} />
    </View>
  );
});

const StyledSwitchIcon = withUnistyles(ArrowRightLeft, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const StyledChevronDownIcon = withUnistyles(ChevronDown, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const StyledChevronRightIcon = withUnistyles(ChevronRight, (theme) => ({
  color: theme.colors.foregroundMuted,
}));

export interface ProviderSwitchMarkerProps {
  serverId?: string | null;
  fromProvider: AgentProvider;
  toProvider: AgentProvider;
  fromModel?: string | null;
  toModel?: string | null;
  context?: ProviderSwitchContextSummary;
}

const providerSwitchStylesheet = StyleSheet.create((theme) => ({
  wrapper: {
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[2],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    width: "100%",
  },
  line: {
    flex: 1,
    minWidth: 12,
    height: 1,
    backgroundColor: theme.colors.border,
  },
  triggerButton: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "85%",
  },
  triggerContent: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
    gap: theme.spacing[1.5],
  },
  triggerText: {
    flexShrink: 1,
    minWidth: 0,
    fontFamily: theme.fontFamily.ui,
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
  chevronSlot: {
    width: 12,
    height: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  detailsCard: {
    alignSelf: "center",
    maxWidth: 480,
    width: "100%",
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    gap: theme.spacing[1],
  },
  detailRow: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
}));

function resolveProviderSwitchLabel(
  provider: string,
  entries: ReturnType<typeof useProvidersSnapshot>["entries"],
): string {
  return entries?.find((entry) => entry.provider === provider)?.label ?? provider;
}

function resolveProviderSwitchModelLabel(
  provider: string,
  modelId: string | null | undefined,
  entries: ReturnType<typeof useProvidersSnapshot>["entries"],
): string | null {
  if (!modelId) return null;
  const entry = entries?.find((candidate) => candidate.provider === provider);
  return entry?.models?.find((model) => model.id === modelId)?.label ?? modelId;
}

function formatProviderSwitchEndpoint(providerLabel: string, modelLabel: string | null): string {
  return modelLabel ? `${providerLabel} (${modelLabel})` : providerLabel;
}

export const ProviderSwitchMarker = memo(function ProviderSwitchMarker({
  serverId = null,
  fromProvider,
  toProvider,
  fromModel,
  toModel,
  context,
}: ProviderSwitchMarkerProps) {
  const { t } = useTranslation();
  const { entries: providerEntries } = useProvidersSnapshot(serverId);
  const [expanded, setExpanded] = useState(false);
  const handleToggle = useCallback(() => setExpanded((prev) => !prev), []);

  const fromLabel = resolveProviderSwitchLabel(fromProvider, providerEntries);
  const toLabel = resolveProviderSwitchLabel(toProvider, providerEntries);
  const fromModelLabel = resolveProviderSwitchModelLabel(fromProvider, fromModel, providerEntries);
  const toModelLabel = resolveProviderSwitchModelLabel(toProvider, toModel, providerEntries);

  const title = t("message.providerSwitch.switched", {
    from: fromLabel,
    to: toLabel,
  });
  const contextLine = context
    ? t("message.providerSwitch.contextSummary", {
        count: context.includedItems,
        chars: context.charCount.toLocaleString(),
        budget: context.budgetChars.toLocaleString(),
      })
    : null;
  const reasonsLine =
    context?.truncated && context.omittedReasons?.length
      ? t("message.providerSwitch.trimmed", {
          reasons: context.omittedReasons
            .map((reason) => {
              if (reason === "tail_window_limit") {
                return t("message.providerSwitch.reasonTailWindow");
              }
              if (reason === "char_budget") {
                return t("message.providerSwitch.reasonCharBudget");
              }
              return reason;
            })
            .join(", "),
        })
      : null;

  let chevronIcon: React.ReactNode = null;
  if (context) {
    chevronIcon = expanded ? (
      <StyledChevronDownIcon size={12} />
    ) : (
      <StyledChevronRightIcon size={12} />
    );
  }

  return (
    <View style={providerSwitchStylesheet.wrapper} testID="provider-switch-marker">
      <View style={providerSwitchStylesheet.row}>
        <View style={providerSwitchStylesheet.line} />
        <Button
          variant="ghost"
          size="sm"
          style={providerSwitchStylesheet.triggerButton}
          onPress={context ? handleToggle : undefined}
          accessibilityLabel={title}
          testID="provider-switch-marker-toggle"
        >
          <View style={providerSwitchStylesheet.triggerContent}>
            <StyledSwitchIcon size={12} />
            <Text
              style={providerSwitchStylesheet.triggerText}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {title}
            </Text>
            <View style={providerSwitchStylesheet.chevronSlot}>{chevronIcon}</View>
          </View>
        </Button>
        <View style={providerSwitchStylesheet.line} />
      </View>
      {expanded && context ? (
        <View style={providerSwitchStylesheet.detailsCard} testID="provider-switch-marker-details">
          <Text style={providerSwitchStylesheet.detailRow}>
            {`${formatProviderSwitchEndpoint(fromLabel, fromModelLabel)} → ${formatProviderSwitchEndpoint(toLabel, toModelLabel)}`}
          </Text>
          {contextLine ? (
            <Text style={providerSwitchStylesheet.detailRow}>{contextLine}</Text>
          ) : null}
          {reasonsLine ? (
            <Text style={providerSwitchStylesheet.detailRow}>{reasonsLine}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

interface TodoListCardProps {
  items: TodoEntry[];
  activity: TaskActivity;
  disableOuterSpacing?: boolean;
}

function taskActivityIcon(activity: TaskActivity) {
  switch (activity.type) {
    case "added":
      return Plus;
    case "started":
      return CircleDot;
    case "completed":
      return Check;
    default:
      return CheckSquare;
  }
}

const todoListCardStylesheet = StyleSheet.create((theme) => ({
  detailsWrapper: {
    padding: theme.spacing[2],
  },
  list: {
    gap: theme.spacing[1],
  },
  emptyText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));

export const TodoListCard = memo(function TodoListCard({
  items,
  activity,
  disableOuterSpacing,
}: TodoListCardProps) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const activityDisplay = useMemo(() => {
    if (activity.type === "created") {
      return {
        label: t("message.todo.activity.created", { count: activity.count }),
        secondaryLabel: undefined,
      };
    }
    return {
      label: t(`message.todo.activity.${activity.type}`),
      secondaryLabel: activity.task,
    };
  }, [activity, t]);

  const hold = useDisclosureHold();
  const toggleExpanded = useCallback(() => setIsExpanded((prev) => !prev), []);
  const handleToggle = useCallback(() => hold(toggleExpanded), [hold, toggleExpanded]);

  const renderDetails = useCallback(() => {
    return (
      <View style={todoListCardStylesheet.detailsWrapper}>
        <View style={todoListCardStylesheet.list}>
          {items.length === 0 ? (
            <Text style={todoListCardStylesheet.emptyText}>{t("message.todo.empty")}</Text>
          ) : (
            items.map((item) => <TaskListRow key={item.id ?? item.text} task={item} />)
          )}
        </View>
      </View>
    );
  }, [items, t]);

  return (
    <ExpandableBadge
      label={activityDisplay.label}
      secondaryLabel={activityDisplay.secondaryLabel}
      icon={taskActivityIcon(activity)}
      isExpanded={isExpanded}
      onToggle={handleToggle}
      renderDetails={renderDetails}
      disableOuterSpacing={disableOuterSpacing}
    />
  );
});

interface ExpandableBadgeProps {
  label: string;
  secondaryLabel?: string;
  /** Sits between the labels and keeps its width while the secondary label truncates. Memoize it. */
  renderQualifier?: RenderQualifier;
  icon?: ComponentType<{ size?: number; color?: string }>;
  isExpanded: boolean;
  style?: StyleProp<ViewStyle>;
  onToggle?: () => void;
  onOpenFile?: () => void;
  onDetailHoverChange?: (hovered: boolean) => void;
  renderDetails?: (options: { isPreview: boolean }) => ReactNode;
  /**
   * Show the detail card clamped instead of hiding it until clicked. A payload tool's card is
   * the point of the row — a Bash call is its IN/OUT, an Edit is its diff — so trace previews a
   * few lines and expands to full on click, rather than starting from nothing.
   */
  showCollapsedPreview?: boolean;
  isLoading?: boolean;
  isError?: boolean;
  /**
   * Draw a status dot instead of the per-tool glyph. Every node then occupies the same width,
   * which is what lets the trace style show one straight left edge.
   */
  showStatusDot?: boolean;
  /**
   * Colours the status dot when the call errored. Wider than `isError`: a shell command that ran
   * and exited non-zero is a failure worth seeing, but not a warning triangle under "cards", so
   * the two stay separate. Callers that draw dots pass the whole truth; it does not fall back.
   */
  hasErrored?: boolean;
  isLastInSequence?: boolean;
  disableOuterSpacing?: boolean;
  borderlessWhenExpanded?: boolean;
  testID?: string;
}

interface ExpandableBadgeSecondaryLabelProps {
  secondaryLabel?: string;
  secondaryLabelStyle: StyleProp<TextStyle>;
  onLayout: ((event: LayoutChangeEvent) => void) | undefined;
}

function ExpandableBadgeSecondaryLabel({
  secondaryLabel,
  secondaryLabelStyle,
  onLayout,
}: ExpandableBadgeSecondaryLabelProps) {
  if (!secondaryLabel) {
    return null;
  }
  return (
    <Text style={secondaryLabelStyle} numberOfLines={1} onLayout={onLayout}>
      {secondaryLabel}
    </Text>
  );
}

interface ExpandableBadgeLabelRowProps {
  label: string;
  labelStyle: StyleProp<TextStyle>;
  secondaryLabel?: string;
  secondaryLabelStyle: StyleProp<TextStyle>;
  renderQualifier?: RenderQualifier;
  qualifierPaint: QualifierPaint;
  isLoading: boolean;
}

function ExpandableBadgeLabelRow({
  label,
  labelStyle,
  secondaryLabel,
  secondaryLabelStyle,
  renderQualifier,
  qualifierPaint,
  isLoading,
}: ExpandableBadgeLabelRowProps) {
  const measuring = useLabelMeasurements(isLoading);
  const restingSecondaryLabelStyle = useMemo(
    () => [expandableBadgeStylesheet.secondaryText, expandableBadgeStylesheet.secondaryLabel],
    [],
  );
  return (
    <View style={expandableBadgeStylesheet.labelRow} onLayout={measuring.onRowLayout}>
      <Text style={labelStyle} numberOfLines={1} onLayout={measuring.onLabelLayout}>
        {label}
      </Text>
      {renderQualifier ? (
        <View style={expandableBadgeStylesheet.qualifier}>{renderQualifier(qualifierPaint)}</View>
      ) : null}
      <ExpandableBadgeSecondaryLabel
        secondaryLabel={secondaryLabel}
        secondaryLabelStyle={secondaryLabelStyle}
        onLayout={measuring.onSecondaryLayout}
      />
      {isLoading ? (
        <LabelShimmer
          label={label}
          secondaryLabel={secondaryLabel}
          labelStyle={expandableBadgeStylesheet.label}
          secondaryLabelStyle={restingSecondaryLabelStyle}
          renderQualifier={renderQualifier}
          qualifierStyle={expandableBadgeStylesheet.qualifier}
          qualifierTextStyle={expandableBadgeStylesheet.secondaryText}
          measurements={measuring.measurements}
        />
      ) : null}
    </View>
  );
}

// HACK: lucide ships every icon inside a 24×24 viewBox where the path
// doesn't touch the edges — there's per-icon internal padding. The layout
// already places the SVG element's box on the rail, but the visible glyph
// inside the SVG sits inset by a few pixels (and the inset amount differs
// per icon — chevron-right paints only in the right half of its viewBox,
// regular tool icons paint roughly the full viewBox minus ~1 unit margin).
//
// Lucide has no viewBox knob, so the only way to nudge the visible glyph
// flush with the rail is a per-icon negative margin. Cosmetic; not exact —
// every lucide icon has slightly different padding and we're not measuring
// each one. Two buckets is the compromise:
//   - LUCIDE_TOOL_ICON_NUDGE_LEFT: regular tool icons (path mostly fills
//     the viewBox); needs ~1px left shift.
//   - LUCIDE_CHEVRON_NUDGE_LEFT: chevron-right (path in right half of
//     viewBox, and drawn larger than the tool icons); needs ~4px left shift.
// If we ever want this exact, the principled fix is a custom <Svg> wrapper
// with a tight viewBox per icon — see option (2) in the design discussion.
const LUCIDE_TOOL_ICON_NUDGE_LEFT: ViewStyle = { marginLeft: -1 };
const LUCIDE_CHEVRON_NUDGE_LEFT: ViewStyle = { marginLeft: -4 };
// 1.3× the 12px tool icons. The chevron takes its size and direction from the icon itself because a
// scale or rotate transform inside a scroll view stops GPUI from compositing its scroll layer.
const DISCLOSURE_CHEVRON_SIZE = 15.6;

/**
 * Lines of content a collapsed payload card shows. A pixel clamp slices whatever line it lands
 * in and leaves a half-rendered row, so the card is bounded by whole lines instead.
 */
const COLLAPSED_PREVIEW_LINES = 3;
/** Rows stack fast on a phone, so the teaser is shorter there. */
const COMPACT_COLLAPSED_PREVIEW_LINES = 2;

function resolveDetailContent(input: {
  renderDetails?: (options: { isPreview: boolean }) => ReactNode;
  isExpanded: boolean;
  showCollapsedPreview: boolean | undefined;
}): ReactNode {
  if (!input.renderDetails) {
    return null;
  }
  if (input.isExpanded) {
    return input.renderDetails({ isPreview: false });
  }
  return input.showCollapsedPreview ? input.renderDetails({ isPreview: true }) : null;
}

function badgeSpacingStyle(isLastInSequence: boolean, showStatusDot: boolean) {
  if (isLastInSequence) {
    return showStatusDot
      ? expandableBadgeStylesheet.containerLastInSequenceTrace
      : expandableBadgeStylesheet.containerLastInSequence;
  }
  return showStatusDot
    ? expandableBadgeStylesheet.containerSpacingTrace
    : expandableBadgeStylesheet.containerSpacing;
}

function statusDotToneStyle(hasErrored: boolean | undefined, isActive: boolean) {
  if (hasErrored) {
    return expandableBadgeStylesheet.statusDotFailed;
  }
  if (isActive) {
    return expandableBadgeStylesheet.statusDotActive;
  }
  return expandableBadgeStylesheet.statusDotComplete;
}

function renderExpandableBadgeIcon({
  isError,
  hasErrored,
  isActive,
  showStatusDot,
  ThemedIcon,
}: {
  isError: boolean;
  hasErrored: boolean | undefined;
  isActive: boolean;
  showStatusDot: boolean;
  ThemedIcon: ComponentType<{ size?: number; uniProps?: typeof foregroundColorMapping }> | null;
}): ReactNode {
  if (showStatusDot) {
    return (
      <View style={expandableBadgeStylesheet.statusDotSlot}>
        <View
          style={[expandableBadgeStylesheet.statusDot, statusDotToneStyle(hasErrored, isActive)]}
        />
      </View>
    );
  }
  if (isError) {
    return (
      <View style={LUCIDE_TOOL_ICON_NUDGE_LEFT}>
        <ThemedTriangleAlertIcon size={12} opacity={0.8} uniProps={destructiveColorMapping} />
      </View>
    );
  }
  if (ThemedIcon) {
    return (
      <View style={LUCIDE_TOOL_ICON_NUDGE_LEFT}>
        <ThemedIcon
          size={12}
          uniProps={isActive ? foregroundColorMapping : mutedForegroundColorMapping}
        />
      </View>
    );
  }
  return null;
}

function renderExpandableBadgeIconSlot({
  showChevron,
  isExpanded,
  iconNode,
}: {
  showChevron: boolean;
  isExpanded: boolean;
  iconNode: ReactNode;
}): ReactNode {
  if (showChevron) {
    const Chevron = isExpanded ? ThemedChevronDownIcon : ThemedChevronRightIcon;
    return (
      <View style={LUCIDE_CHEVRON_NUDGE_LEFT}>
        <Chevron size={DISCLOSURE_CHEVRON_SIZE} uniProps={foregroundColorMapping} />
      </View>
    );
  }
  return iconNode;
}

function useDetailWheelPropagationBlocker(input: {
  detailWrapperRef: React.RefObject<View | null>;
  enabled: boolean;
}): void {
  const { detailWrapperRef, enabled } = input;
  useEffect(() => {
    if (!enabled) {
      return () => {};
    }
    const rawRef: unknown = detailWrapperRef.current;
    if (!(rawRef instanceof HTMLElement)) {
      return () => {};
    }
    const node = rawRef;
    const stopWheelPropagation = (event: WheelEvent) => {
      if (shouldStopDetailWheelPropagation(node, event)) {
        event.stopPropagation();
      }
    };
    node.addEventListener("wheel", stopWheelPropagation, { passive: true });
    return () => {
      node.removeEventListener("wheel", stopWheelPropagation);
    };
  }, [detailWrapperRef, enabled]);
}

export const ExpandableBadge = memo(function ExpandableBadge({
  label,
  style,
  secondaryLabel,
  renderQualifier,
  icon,
  isExpanded,
  onToggle,
  onOpenFile,
  onDetailHoverChange,
  renderDetails,
  isLoading = false,
  isError = false,
  showStatusDot = false,
  hasErrored,
  showCollapsedPreview,
  isLastInSequence = false,
  disableOuterSpacing,
  borderlessWhenExpanded = false,
  testID,
}: ExpandableBadgeProps) {
  const { t } = useTranslation();
  const resolvedDisableOuterSpacing = useDisableOuterSpacing(disableOuterSpacing);
  const { finePointer } = usePointerCapabilities();
  const [isHovered, setIsHovered] = useState(false);
  const [isOpenFileHovered, setIsOpenFileHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const isInteractive = Boolean(onToggle);
  const hasDetailContent = Boolean(renderDetails);
  const detailContent = resolveDetailContent({ renderDetails, isExpanded, showCollapsedPreview });
  const detailWrapperRef = useRef<View | null>(null);
  const canPressDetailContent = canPressDetailSurface({
    hasDetailContent: Boolean(detailContent),
    isExpanded,
    showCollapsedPreview,
    isInteractive,
  });
  // Pointer cursor on the collapsed teaser only. Expanded, the card is code you select, and a
  // pointer over it would promise a click where a drag is what you want.
  const showDetailPressCursor = canPressDetailContent && !isExpanded;

  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => {
    setIsHovered(false);
    setIsPressed(false);
  }, []);
  const handlePressIn = useCallback(() => setIsPressed(true), []);
  const handlePressOut = useCallback(() => setIsPressed(false), []);
  const handleDetailPress = useCallback(() => {
    if (hasActiveTextSelection()) {
      return;
    }
    onToggle?.();
  }, [onToggle]);
  const handleDetailHoverIn = useCallback(() => onDetailHoverChange?.(true), [onDetailHoverChange]);
  const handleDetailHoverOut = useCallback(
    () => onDetailHoverChange?.(false),
    [onDetailHoverChange],
  );
  const handleOpenFilePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation?.();
      onOpenFile?.();
    },
    [onOpenFile],
  );
  const handleOpenFileHoverIn = useCallback(() => setIsOpenFileHovered(true), []);
  const handleOpenFileHoverOut = useCallback(() => setIsOpenFileHovered(false), []);

  useDetailWheelPropagationBlocker({
    detailWrapperRef,
    enabled: !isNative && isExpanded && hasDetailContent,
  });

  const containerStyle = useMemo(
    () => [
      expandableBadgeStylesheet.container,
      !resolvedDisableOuterSpacing && badgeSpacingStyle(isLastInSequence, showStatusDot),
      style,
    ],
    [isLastInSequence, resolvedDisableOuterSpacing, showStatusDot, style],
  );

  const pressableStyle = useMemo(
    () => [
      expandableBadgeStylesheet.pressable,
      isPressed && isInteractive ? expandableBadgeStylesheet.pressablePressed : null,
      isExpanded && expandableBadgeStylesheet.pressableExpanded,
      isExpanded &&
        (borderlessWhenExpanded
          ? expandableBadgeStylesheet.pressableExpandedDetached
          : expandableBadgeStylesheet.pressableExpandedAttached),
    ],
    [borderlessWhenExpanded, isExpanded, isInteractive, isPressed],
  );

  const detailWrapperStyle = useMemo(
    () => [
      expandableBadgeStylesheet.detailWrapper,
      borderlessWhenExpanded && expandableBadgeStylesheet.detailWrapperBorderless,
      showStatusDot && expandableBadgeStylesheet.detailWrapperTrace,
      showDetailPressCursor && expandableBadgeStylesheet.detailWrapperPreview,
    ],
    [borderlessWhenExpanded, showDetailPressCursor, showStatusDot],
  );

  const accessibilityState = useMemo(
    () => (isInteractive ? { expanded: isExpanded } : undefined),
    [isExpanded, isInteractive],
  );

  /**
   * No button role here, deliberately. The header row is already the announced toggle, and the
   * detail surface holds its own controls — a copy button, a link — which a button role would
   * nest inside another button. This press is a pointer convenience over the same action.
   */
  const detailPressProps = useMemo(
    () => (canPressDetailContent ? { onPress: handleDetailPress } : {}),
    [canPressDetailContent, handleDetailPress],
  );

  const isActive = isHovered || isExpanded;

  const labelStyle = useMemo(
    () => [
      expandableBadgeStylesheet.label,
      !secondaryLabel && expandableBadgeStylesheet.labelShrinkable,
      isActive && expandableBadgeStylesheet.labelActive,
      isLoading && expandableBadgeStylesheet.labelLoading,
    ],
    [isActive, isLoading, secondaryLabel],
  );

  // The title and the qualifier share this; the title only adds its margin.
  const secondaryTextStyle = useMemo(
    () => [
      expandableBadgeStylesheet.secondaryText,
      isActive && expandableBadgeStylesheet.secondaryTextActive,
    ],
    [isActive],
  );

  const secondaryLabelStyle = useMemo(
    () => [...secondaryTextStyle, expandableBadgeStylesheet.secondaryLabel],
    [secondaryTextStyle],
  );

  const qualifierPaint = useMemo<QualifierPaint>(
    () => ({
      textStyle: secondaryTextStyle,
      iconColorMapping: isActive ? foregroundColorMapping : foregroundMutedColorMapping,
    }),
    [isActive, secondaryTextStyle],
  );

  const ThemedIcon = useMemo(() => (icon ? withUnistyles(icon) : null), [icon]);
  const iconNode = renderExpandableBadgeIcon({
    isError,
    hasErrored,
    isActive,
    showStatusDot,
    ThemedIcon,
  });
  const iconSlotNode = renderExpandableBadgeIconSlot({
    showChevron: isInteractive && isActive,
    isExpanded,
    iconNode,
  });

  const pressHandlers = isInteractive
    ? {
        onPress: onToggle,
        onPressIn: handlePressIn,
        onPressOut: handlePressOut,
        accessibilityRole: "button" as const,
      }
    : {};

  const allowsBadgePointerHover = finePointer || isWeb;

  return (
    <View
      style={containerStyle}
      testID={testID}
      onPointerEnter={allowsBadgePointerHover ? handleHoverIn : undefined}
      onPointerLeave={allowsBadgePointerHover ? handleHoverOut : undefined}
    >
      <View style={[pressableStyle, expandableBadgeStylesheet.headerRow]}>
        <Pressable
          {...pressHandlers}
          disabled={!isInteractive}
          accessibilityState={accessibilityState}
          style={expandableBadgeStylesheet.disclosureButton}
        >
          <View style={expandableBadgeStylesheet.iconBadge}>{iconSlotNode}</View>
          <ExpandableBadgeLabelRow
            label={label}
            labelStyle={labelStyle}
            secondaryLabel={secondaryLabel}
            secondaryLabelStyle={secondaryLabelStyle}
            renderQualifier={renderQualifier}
            qualifierPaint={qualifierPaint}
            isLoading={isLoading}
          />
        </Pressable>
        {onOpenFile && isHovered ? (
          <Pressable
            onPress={handleOpenFilePress}
            onHoverIn={handleOpenFileHoverIn}
            onHoverOut={handleOpenFileHoverOut}
            accessibilityRole="button"
            accessibilityLabel={t("message.actions.openFile")}
            testID="tool-call-open-file"
            style={expandableBadgeStylesheet.openFileButton}
            hitSlop={6}
          >
            <ThemedFileSymlinkIcon
              size={14}
              uniProps={isOpenFileHovered ? foregroundColorMapping : foregroundMutedColorMapping}
            />
          </Pressable>
        ) : null}
      </View>
      {detailContent ? (
        <Pressable
          ref={detailWrapperRef}
          testID="tool-call-detail"
          style={detailWrapperStyle}
          tabIndex={-1}
          {...detailPressProps}
          onHoverIn={handleDetailHoverIn}
          onHoverOut={handleDetailHoverOut}
        >
          {detailContent}
        </Pressable>
      ) : null}
    </View>
  );
}, areExpandableBadgePropsEqual);

function areExpandableBadgePropsEqual(previous: ExpandableBadgeProps, next: ExpandableBadgeProps) {
  if (previous.label !== next.label) return false;
  if (previous.secondaryLabel !== next.secondaryLabel) return false;
  if (previous.renderQualifier !== next.renderQualifier) return false;
  if (previous.icon !== next.icon) return false;
  if (previous.isExpanded !== next.isExpanded) return false;
  if (previous.style !== next.style) return false;
  if (previous.isLoading !== next.isLoading) return false;
  if (previous.isError !== next.isError) return false;
  if (previous.isLastInSequence !== next.isLastInSequence) return false;
  if (previous.disableOuterSpacing !== next.disableOuterSpacing) return false;
  if (previous.borderlessWhenExpanded !== next.borderlessWhenExpanded) return false;
  if (previous.testID !== next.testID) return false;
  if (previous.onToggle !== next.onToggle) return false;
  if (previous.onOpenFile !== next.onOpenFile) return false;
  if (previous.onDetailHoverChange !== next.onDetailHoverChange) return false;
  if (previous.renderDetails !== next.renderDetails) return false;
  return true;
}

interface ToolCallProps {
  serverId?: string;
  toolName: string;
  mcp?: McpToolIdentity;
  args?: unknown;
  result?: unknown;
  error?: unknown;
  status: "executing" | "running" | "completed" | "failed" | "canceled";
  detail?: ToolCallDetail;
  cwd?: string;
  metadata?: Record<string, unknown>;
  isLastInSequence?: boolean;
  disableOuterSpacing?: boolean;
  onInlineDetailsHoverChange?: (hovered: boolean) => void;
  onInlineDetailsExpandedChange?: (expanded: boolean) => void;
  onOpenFilePath?: (filePath: string) => void;
  defaultExpanded?: boolean;
  forceInline?: boolean;
  maxDetailHeight?: number;
  itemId: string;
  /** Shown as its own row rather than inside a tool call group. */
  standalone?: boolean;
}

export const ToolCall = memo(function ToolCall({
  serverId,
  toolName,
  mcp,
  args,
  result,
  error,
  status,
  detail,
  cwd,
  metadata,
  isLastInSequence = false,
  disableOuterSpacing,
  onInlineDetailsHoverChange,
  onInlineDetailsExpandedChange,
  onOpenFilePath,
  defaultExpanded,
  forceInline = false,
  maxDetailHeight = 400,
  itemId,
  standalone = true,
}: ToolCallProps) {
  const { openToolCall } = useToolCallSheet();
  const { expanded: isExpanded, toggle: toggleExpanded } = useToolCallExpanded({
    callId: itemId,
    defaultExpanded: defaultExpanded ?? false,
    standalone,
  });

  const isMobile = useIsCompactFormFactor();
  const shouldRenderInline = !isMobile || forceInline;
  const hold = useDisclosureHold();

  const effectiveDetail = useMemo<ToolCallDetail | undefined>(() => {
    if (detail) {
      return detail;
    }
    if (args !== undefined || result !== undefined) {
      return {
        type: "unknown",
        input: args ?? null,
        output: result ?? null,
      };
    }
    return undefined;
  }, [detail, args, result]);

  const presentation = useToolCallPresentation({
    serverId,
    toolName,
    mcp,
    status,
    error: error ?? null,
    detail: effectiveDetail,
    metadata,
    cwd,
  });
  // Read the transcript style where the row uses it rather than threading it through memoized rows.
  const isTraceTranscript = useAppSettings().settings.chatTranscriptStyle === "trace";
  const detailDisplay = resolveToolCallDetailDisplay({
    detail: effectiveDetail,
    error,
    status,
    summary: presentation.summary,
    isTrace: isTraceTranscript,
    isCompact: isMobile,
  });
  const canOpenDetails = presentation.canOpenDetails && detailDisplay.canToggle;
  const handleOpenFile = useMemo(() => {
    const openFilePath = presentation.openFilePath;
    if (!openFilePath || !onOpenFilePath) {
      return undefined;
    }
    return () => onOpenFilePath(openFilePath);
  }, [presentation.openFilePath, onOpenFilePath]);

  const handleToggle = useCallback(() => {
    if (!shouldRenderInline) {
      openToolCall({
        toolName,
        mcp,
        displayName: presentation.displayName,
        summary: presentation.summary,
        detail: presentation.detail,
        errorText: presentation.errorText,
        icon: presentation.icon,
        showLoadingSkeleton: presentation.isLoadingDetails,
      });
    } else {
      hold(toggleExpanded);
    }
  }, [
    hold,
    shouldRenderInline,
    toggleExpanded,
    openToolCall,
    toolName,
    mcp,
    presentation.detail,
    presentation.displayName,
    presentation.summary,
    presentation.errorText,
    presentation.icon,
    presentation.isLoadingDetails,
  ]);

  useEffect(() => {
    if (!onInlineDetailsHoverChange || !shouldRenderInline || isExpanded) {
      return;
    }
    onInlineDetailsHoverChange(false);
  }, [isExpanded, shouldRenderInline, onInlineDetailsHoverChange]);

  useEffect(() => {
    if (!onInlineDetailsExpandedChange) {
      return;
    }
    if (!shouldRenderInline) {
      onInlineDetailsExpandedChange(false);
      return;
    }
    onInlineDetailsExpandedChange(isExpanded);
  }, [isExpanded, shouldRenderInline, onInlineDetailsExpandedChange]);

  useEffect(() => {
    if (!onInlineDetailsExpandedChange) {
      return () => {};
    }
    return () => {
      onInlineDetailsExpandedChange(false);
    };
  }, [onInlineDetailsExpandedChange]);

  // Render inline details for desktop
  const { previewLines } = detailDisplay;
  const renderDetails = useCallback(
    ({ isPreview }: { isPreview: boolean }) => {
      // Compact keeps the expanded view in the sheet but still shows the teaser inline: the
      // preview is what makes a trace row readable without opening anything.
      if (!isPreview && !shouldRenderInline) return null;
      return (
        <ToolCallDetailsContent
          borderless
          toolName={toolName}
          mcp={mcp}
          detail={effectiveDetail}
          errorText={presentation.errorText}
          maxHeight={maxDetailHeight}
          previewLines={isPreview ? previewLines : undefined}
          fullExpand={isTraceTranscript && !isPreview}
          showLoadingSkeleton={presentation.isLoadingDetails}
        />
      );
    },
    [
      shouldRenderInline,
      toolName,
      previewLines,
      effectiveDetail,
      presentation.errorText,
      presentation.isLoadingDetails,
      mcp,
      maxDetailHeight,
      isTraceTranscript,
    ],
  );

  if (presentation.isPlan && effectiveDetail?.type === "plan") {
    return (
      <PlanCard
        text={effectiveDetail.text}
        outcome={presentation.planOutcome}
        testID="timeline-plan-card"
        disableOuterSpacing={disableOuterSpacing}
      />
    );
  }

  return (
    <ExpandableBadge
      testID="tool-call-badge"
      label={presentation.displayName}
      secondaryLabel={detailDisplay.summary}
      renderQualifier={presentation.renderQualifier}
      icon={presentation.icon}
      isExpanded={shouldRenderInline && isExpanded}
      onToggle={canOpenDetails ? handleToggle : undefined}
      onOpenFile={handleOpenFile}
      renderDetails={
        presentation.canOpenDetails && (shouldRenderInline || detailDisplay.showCollapsedPreview)
          ? renderDetails
          : undefined
      }
      isLoading={status === "running" || status === "executing"}
      isError={status === "failed"}
      hasErrored={detailDisplay.hasErrored}
      showStatusDot={isTraceTranscript}
      showCollapsedPreview={detailDisplay.showCollapsedPreview}
      isLastInSequence={isLastInSequence}
      disableOuterSpacing={disableOuterSpacing}
      onDetailHoverChange={onInlineDetailsHoverChange}
    />
  );
}, areToolCallPropsEqual);

/**
 * Nothing maps a non-zero shell exit to `status: "failed"` — the exit code rides on the detail
 * instead — so a failing test run would otherwise read as a clean call.
 */
function hasToolCallErrored(detail: ToolCallDetail | undefined, status: string): boolean {
  if (status === "failed") {
    return true;
  }
  return detail?.type === "shell" && typeof detail.exitCode === "number" && detail.exitCode !== 0;
}

const PAYLOAD_DETAIL_TYPES = new Set(["shell", "edit"]);

export function resolveToolCallDetailDisplay({
  detail,
  error,
  status,
  summary,
  isTrace,
  isCompact,
}: {
  detail: ToolCallDetail | undefined;
  error: unknown;
  status: string;
  summary: string | undefined;
  isTrace: boolean;
  isCompact: boolean;
}) {
  const showCollapsedPreview =
    isTrace && detail !== undefined && PAYLOAD_DETAIL_TYPES.has(detail.type);
  return {
    showCollapsedPreview,
    previewLines: isCompact ? COMPACT_COLLAPSED_PREVIEW_LINES : COLLAPSED_PREVIEW_LINES,
    summary: showCollapsedPreview && detail.type === "shell" ? undefined : summary,
    hasErrored: hasToolCallErrored(detail, status),
    canToggle: !isSelfContainedShellRow(detail, error, isTrace),
  };
}

/**
 * A shell row's summary is the command itself. Once trace lets that summary wrap, the header
 * holds the whole payload and the chevron would open a card that only repeats it. Output or an
 * error means the card still carries something the header does not, so the chevron stays.
 */
function isSelfContainedShellRow(
  detail: ToolCallDetail | undefined,
  error: unknown,
  isTrace: boolean,
): boolean {
  if (!isTrace || error || detail?.type !== "shell") {
    return false;
  }
  return (detail.output ?? "").trim().length === 0;
}

function areToolCallPropsEqual(previous: ToolCallProps, next: ToolCallProps) {
  if (previous.toolName !== next.toolName) return false;
  if (previous.mcp !== next.mcp) return false;
  if (previous.serverId !== next.serverId) return false;
  if (previous.args !== next.args) return false;
  if (previous.result !== next.result) return false;
  if (previous.error !== next.error) return false;
  if (previous.status !== next.status) return false;
  if (previous.detail !== next.detail) return false;
  if (previous.cwd !== next.cwd) return false;
  if (previous.metadata !== next.metadata) return false;
  if (previous.isLastInSequence !== next.isLastInSequence) return false;
  if (previous.disableOuterSpacing !== next.disableOuterSpacing) return false;
  if (previous.onOpenFilePath !== next.onOpenFilePath) return false;
  if (previous.defaultExpanded !== next.defaultExpanded) return false;
  if (previous.forceInline !== next.forceInline) return false;
  if (previous.maxDetailHeight !== next.maxDetailHeight) return false;
  if (previous.itemId !== next.itemId) return false;
  if (previous.standalone !== next.standalone) return false;
  return true;
}
