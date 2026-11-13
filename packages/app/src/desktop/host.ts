import { Platform } from "react-native";
import { getElectronHost } from "@/desktop/electron/host";
import type { BrowserKeyboardPolicy } from "@/keyboard";
import type { IdentityColorName } from "@/styles/identity-colors";
import type { HostTransportSpec } from "@getpaseo/protocol/host-target";
import type { PaseoInternalLinkTarget } from "@getpaseo/protocol/internal-link";
import type { SessionInboundMessage, SessionOutboundMessage } from "@getpaseo/protocol/messages";

type BrowserAutomationExecuteRequest = Extract<
  SessionOutboundMessage,
  { type: "browser.automation.execute.request" }
>;
type BrowserAutomationExecuteResponse = Extract<
  SessionInboundMessage,
  { type: "browser.automation.execute.response" }
>;

export type DesktopNotificationPermission = "granted" | "denied" | "default";
export type DesktopWindowChromeMode = "native-mac" | "custom-windows" | "custom-linux";

export interface DesktopDialogAskOptions {
  title?: string;
  okLabel?: string;
  cancelLabel?: string;
  kind?: "info" | "warning" | "error";
}

export interface DesktopDialogOpenOptions {
  title?: string;
  defaultPath?: string;
  directory?: boolean;
  createDirectory?: boolean;
  multiple?: boolean;
  filters?: Array<{
    name: string;
    extensions: string[];
  }>;
}

export interface DesktopDialogAskWithCheckboxOptions extends DesktopDialogAskOptions {
  checkboxLabel: string;
  checkboxChecked?: boolean;
}

export interface DesktopDialogAskWithCheckboxResult {
  confirmed: boolean;
  dontAskAgain: boolean;
}

export interface DesktopDialogBridge {
  ask?: (message: string, options?: DesktopDialogAskOptions) => Promise<boolean>;
  askWithCheckbox?: (
    message: string,
    options: DesktopDialogAskWithCheckboxOptions,
  ) => Promise<DesktopDialogAskWithCheckboxResult>;
  open?: (options?: DesktopDialogOpenOptions) => Promise<string | string[] | null>;
}

export interface DesktopNotificationBridge {
  isSupported?: () => Promise<boolean>;
  sendNotification?: (
    payload: string | { title: string; body?: string; data?: Record<string, unknown> },
  ) => Promise<boolean>;
}

export interface DesktopOpenerBridge {
  openUrl?: (url: string) => Promise<void>;
  listAllowedProtocols?: () => Promise<string[]>;
  resetAllowedProtocols?: () => Promise<void>;
}

export interface DesktopEditorTargetDescriptor {
  id: string;
  label: string;
  kind: "editor" | "file-manager";
  icon: { kind: "image"; dataUrl: string } | { kind: "symbol"; name: "folder" | "terminal" };
}

export interface DesktopEditorOpenTargetInput {
  editorId: string;
  workspacePath: string;
  filePath?: string;
  line?: number;
  column?: number;
}

export interface DesktopEditorBridge {
  listTargets?: (input?: { workspacePath?: string }) => Promise<DesktopEditorTargetDescriptor[]>;
  openTarget?: (input: DesktopEditorOpenTargetInput) => Promise<void>;
  /** Opens a file with the application the operating system associates with it. */
  openDefaultApp?: (input: { path: string }) => Promise<void>;
}

export interface DesktopWebUtilsBridge {
  getPathForFile?: (file: File) => string;
}

export interface DesktopFileDragBridge {
  /** Start an OS-level drag of a local file, as if it was dragged from the file manager. */
  start?: (filePath: string) => Promise<void>;
  /** Write bytes to a local temp file that can be dragged; resolves to its path. */
  stage?: (input: { fileName: string; bytes: Uint8Array }) => Promise<string>;
}

export interface DesktopMenuBridge {
  showContextMenu?: (input?: { kind?: "terminal"; hasSelection?: boolean }) => Promise<void>;
  setCapturingShortcut?: (capturing: boolean) => Promise<void>;
  /** Answers an Edit menu command: whether an editor in the page took it. */
  reportEditCommand?: (requestId: string, handled: boolean) => Promise<void>;
}

export interface DesktopWindowChromeUpdate {
  backgroundColor?: string;
  trafficLightOffsetY?: number;
}

export interface DesktopWindowBridge {
  label?: string;
  minimize?: () => Promise<void>;
  close?: () => Promise<void>;
  toggleMaximize?: () => Promise<void>;
  isMaximized?: () => Promise<boolean>;
  setFullscreen?: (fullscreen: boolean) => Promise<void>;
  isFullscreen?: () => Promise<boolean>;
  updateChrome?: (update: DesktopWindowChromeUpdate) => Promise<void>;
  onResized?: <TEvent = unknown>(
    handler: (event: TEvent) => void,
  ) => Promise<() => void> | (() => void);
  setBadgeCount?: (count?: number) => Promise<void>;
  onDragDropEvent?: <TEvent = unknown>(
    handler: (event: TEvent) => void,
  ) => Promise<() => void> | (() => void);
}

export interface DesktopWindowModuleBridge {
  openNew?: (options?: { pendingOpenProjectPath?: string | null }) => Promise<void>;
  getCurrentWindow?: () => DesktopWindowBridge;
}

export interface DesktopEventsBridge {
  on?: (event: string, handler: (payload: unknown) => void) => Promise<() => void> | (() => void);
}

export interface DesktopAgentNavigationBridge {
  ready?: () => Promise<PaseoInternalLinkTarget | { serverId: string; agentId: string } | null>;
}

export type DesktopBrowserShortcutEvent =
  | { browserId?: string; action: "focus-url" }
  | { browserId: string; action: "new-tab" };

export interface DesktopBrowserNewTabRequestEvent {
  browserId?: string;
  sourceBrowserId: string;
  url: string;
}

export interface DesktopAttachedBrowserRegistration {
  partition: string;
  browserId: string;
  serverId: string;
  workspaceId: string;
  webContentsId: number;
}

export interface DesktopAutomationExecutionContext {
  serverId: string;
  uploadRoot: string | null;
}

export type BrowserProfileColor = IdentityColorName;

export interface BrowserProfileEntry {
  slug: string;
  name: string;
  color: BrowserProfileColor | null;
}

export interface BrowserProfileCatalogEntry {
  slug: string;
  name: string;
  color: BrowserProfileColor;
}

export type BrowserProfileMutationError = "duplicate" | "reserved" | "invalid" | "not_found" | "io";

export type BrowserProfileMutationResult =
  | { ok: true; profile: BrowserProfileCatalogEntry }
  | { ok: false; code: BrowserProfileMutationError };

export type BrowserProfileRemoveResult =
  | { ok: true }
  | { ok: false; code: "reserved" | "invalid" | "not_found" | "io" };

export type DesktopBrowserProxyStatus = "idle" | "connecting" | "ready" | "reconnecting" | "error";

export interface DesktopBrowserProxyStatusSnapshot {
  serverId: string;
  /** Profile slug -> partition, for every profile session bound to this host's proxy. */
  profilePartitions: Record<string, string>;
  status: DesktopBrowserProxyStatus;
  error: string | null;
  socksPort: number | null;
}

export interface DesktopBrowserProxyTicketRequestEvent {
  requestId: string;
  serverId: string;
}

export interface DesktopBrowserBridge {
  readonly profilePartition?: string;
  listProfiles?: () => Promise<BrowserProfileCatalogEntry[]>;
  createProfile?: (input: {
    name: string;
    color?: BrowserProfileColor;
  }) => Promise<BrowserProfileMutationResult>;
  renameProfile?: (input: {
    slug: string;
    name: string;
    color: BrowserProfileColor;
  }) => Promise<BrowserProfileMutationResult>;
  removeProfile?: (input: { slug: string }) => Promise<BrowserProfileRemoveResult>;
  setShortcutPolicy?: (input: BrowserKeyboardPolicy) => Promise<void>;
  registerAttachedBrowser?: (input: DesktopAttachedBrowserRegistration) => Promise<void>;
  unregisterWorkspaceBrowser?: (browserId: string) => Promise<void>;
  setWorkspaceActiveBrowser?: (input: {
    serverId: string;
    workspaceId: string;
    browserId: string | null;
  }) => Promise<void>;
  focus?: (browserId: string) => Promise<boolean>;
  openDevTools?: (browserId: string) => Promise<unknown>;
  clearProfile?: (input?: {
    slug?: string;
    legacyBrowserIds?: string[];
    hostServerIds?: string[];
  }) => Promise<void>;
  ensureHostProxy?: (input: {
    serverId: string;
    target: HostTransportSpec;
    profileSlug?: string;
    forceReconnect?: boolean;
  }) => Promise<DesktopBrowserProxyStatusSnapshot>;
  updateHostProxyTarget?: (input: { serverId: string; target: HostTransportSpec }) => Promise<void>;
  getHostProxyStatus?: (serverId: string) => Promise<DesktopBrowserProxyStatusSnapshot | null>;
  releaseHostProxy?: (serverId: string) => Promise<void>;
  deliverProxyTicket?: (input: {
    requestId: string;
    ticket?: string;
    error?: string;
  }) => Promise<void>;
  executeAutomationCommand?: (
    request: BrowserAutomationExecuteRequest,
    context: DesktopAutomationExecutionContext,
  ) => Promise<BrowserAutomationExecuteResponse["payload"]>;
  acknowledgeFocusGuard?: (input: { token: string; composing: boolean }) => void;
  /** Capture a PNG screenshot of the guest viewport cropped to `rect`. */
  captureElement?: (
    browserId: string,
    rect: { x: number; y: number; width: number; height: number },
  ) => Promise<string | null>;
  /** Copy element text and/or an image to the system clipboard from main. */
  copyElement?: (payload: { text?: string; imageDataUrl?: string }) => Promise<boolean>;
}

export interface DesktopInvokeBridge {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export interface DesktopRecordingMetadata {
  recordingId: string;
  workspaceId: string;
  startedAt: number;
  endedAt?: number;
  status: "recording" | "complete" | "interrupted";
  title?: string;
  captureErrors?: string[];
  recoveryWarnings?: string[];
  audioRequested?: boolean;
  audioStatus?: "starting" | "captured" | "unavailable" | "disabled";
  audioReason?: string;
}
/** The agent that started a recording; absent when the person started it. */
export interface DesktopRecordingAgentOwner {
  serverId: string;
  agentId: string;
}
export interface DesktopRecordingState {
  recordingId: string;
  browserId: string;
  agent?: DesktopRecordingAgentOwner;
  status: "starting" | "recording" | "stopping" | "complete" | "interrupted";
  reason?: "quota" | "disk-full";
  audioRequested?: boolean;
  audioStatus?: "starting" | "captured" | "unavailable" | "disabled";
  audioReason?: string;
}
export interface DesktopRecordingMediaSegment {
  streamId: string;
  segmentId: string;
  startMs: number;
  durationMs: number;
  mimeType: string;
  track?: "video" | "audio" | "combined";
  codec?: string;
  generationId?: string;
  sequence?: number;
}
export interface DesktopRecordingBridge {
  active(input: { browserId: string }): Promise<DesktopRecordingState | null>;
  start(input: {
    browserId: string;
    audio?: boolean;
    agent?: DesktopRecordingAgentOwner;
  }): Promise<{ recordingId: string; status: string }>;
  stop(input: { recordingId: string }): Promise<void>;
  list(input: { workspaceId: string }): Promise<{
    recordings: DesktopRecordingMetadata[];
    incomplete: string[];
    recoveryError?: string | null;
  }>;
  listMedia(input: { recordingId: string; cursor: string | null; limit: number }): Promise<{
    segments: DesktopRecordingMediaSegment[];
    incomplete: Array<{ streamId: string | null; segmentId: string | null; reason: string }>;
    nextCursor: string | null;
    pending: boolean;
  }>;
  readEvents(input: {
    recordingId: string;
    cursor: number;
    maxBytes: number;
  }): Promise<{ events: unknown[]; nextCursor: number | null; incompleteTail: boolean }>;
  readMedia(input: {
    recordingId: string;
    streamId: string;
    segmentId: string;
    offset: number;
    length: number;
  }): Promise<{ bytes: Uint8Array; totalBytes: number; sha256: string }>;
  readExportEvents(input: {
    recordingId: string;
    offset: number;
    length: number;
  }): Promise<{ bytes: Uint8Array; totalBytes: number }>;
  listShareAudit(input: {
    recordingId: string;
  }): Promise<import("@/attachments/recording-share").RecordingShareAudit[]>;
  forgetCorruptShareAudit(input: { recordingId: string }): Promise<void>;
  changeShareAudit(input: {
    recordingId: string;
    entry?: import("@/attachments/recording-share").RecordingShareAudit;
    removeShareId?: string;
  }): Promise<void>;
  delete(input: { recordingId: string }): Promise<void>;
  onState(handler: (state: DesktopRecordingState) => void): () => void;
}

export interface DesktopHostBridge {
  platform?: string;
  deviceName?: string;
  osVersion?: string;
  windowChromeMode?: string;
  browserHostLabel?: string;
  browserHostInstanceId?: string;
  invoke?: DesktopInvokeBridge["invoke"];
  getPendingOpenProject?: () => Promise<string | null>;
  agentNavigation?: DesktopAgentNavigationBridge;
  events?: DesktopEventsBridge;
  window?: DesktopWindowModuleBridge;
  dialog?: DesktopDialogBridge;
  notification?: DesktopNotificationBridge;
  opener?: DesktopOpenerBridge;
  editor?: DesktopEditorBridge;
  webUtils?: DesktopWebUtilsBridge;
  fileDrag?: DesktopFileDragBridge;
  menu?: DesktopMenuBridge;
  browser?: DesktopBrowserBridge;
  recording?: DesktopRecordingBridge;
}

declare global {
  interface Window {
    paseoDesktop?: DesktopHostBridge;
  }
}

export function getDesktopHost(): DesktopHostBridge | null {
  if (Platform.OS !== "web") {
    return null;
  }
  return getElectronHost();
}

export function isElectronRuntime(): boolean {
  return getDesktopHost() !== null;
}

export function isElectronRuntimeMac(): boolean {
  if (!isElectronRuntime()) {
    return false;
  }
  if (typeof navigator === "undefined") {
    return false;
  }
  const hostPlatform = getDesktopHost()?.platform?.toLowerCase();
  if (hostPlatform === "darwin" || hostPlatform === "mac" || hostPlatform === "macos") {
    return true;
  }
  const ua = navigator.userAgent;
  return ua.includes("Mac OS") || ua.includes("Macintosh");
}

export function getDesktopWindowChromeMode(): DesktopWindowChromeMode | null {
  const host = getDesktopHost();
  if (!host) return null;
  const mode = host.windowChromeMode;
  if (mode === "native-mac" || mode === "custom-windows" || mode === "custom-linux") {
    return mode;
  }
  // COMPAT(windowChromeMode): added in v0.5.3; remove after 2026-11-25.
  if (isElectronRuntimeMac()) return "native-mac";
  if (host.platform?.toLowerCase() === "linux") return "custom-linux";
  return "custom-windows";
}
