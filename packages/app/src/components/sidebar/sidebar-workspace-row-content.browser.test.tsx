import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it } from "vitest";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { ToastProvider } from "@/contexts/toast-context";
import { i18n } from "@/i18n/i18next";
import { CompactViewportContext } from "@/shell-layout/viewport-context";
import { SidebarWorkspaceRowFrame } from "./sidebar-workspace-row-content";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);

afterEach(() => {
  act(() => {
    root.render(null);
  });
});

function makeWorkspace(): SidebarWorkspaceEntry {
  return {
    workspaceKey: "srv-1:ws-1",
    serverId: "srv-1",
    workspaceId: "ws-1",
    projectViewKey: "prj-1",
    projectName: "Project 1",
    projectRootPath: "/repo/prj-1",
    workspaceDirectory: "/repo/prj-1/ws-1",
    workspaceDirectoryLabel: "ws-1",
    projectKind: "git",
    workspaceKind: "worktree",
    name: "ws-1",
    title: null,
    currentBranch: null,
    statusBucket: "done",
    statusEnteredAt: null,
    waitingOn: 0,
    heartbeatCount: 0,
    createdAt: null,
    lastUserMessageAt: null,
    archivingAt: null,
    diffStat: null,
    prHint: null,
    archiveHasUncommittedChanges: null,
    archiveUnpushedCommitCount: null,
    agents: [],
    scripts: [],
    hasRunningScripts: false,
  };
}

describe("SidebarWorkspaceRowFrame", () => {
  it("ignores touch pointerenter/pointerleave events and bypasses WorkspaceHoverCard when compact", async () => {
    const workspace = makeWorkspace();
    const queryClient = new QueryClient();
    const states: boolean[] = [];

    const frame = (
      <View testID="frame-host">
        <SidebarWorkspaceRowFrame workspace={workspace}>
          {({ isHovered, hoverHandlers }) => {
            states.push(isHovered);
            return (
              <View
                testID="row-hover-target"
                data-hovered={isHovered ? "true" : "false"}
                {...hoverHandlers}
              />
            );
          }}
        </SidebarWorkspaceRowFrame>
      </View>
    );

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <ToastProvider>
              <SafeAreaProvider>
                <CompactViewportContext.Provider value={true}>
                  {frame}
                </CompactViewportContext.Provider>
              </SafeAreaProvider>
            </ToastProvider>
          </I18nextProvider>
        </QueryClientProvider>,
      );
    });

    const host = document.querySelector<HTMLElement>('[data-testid="frame-host"]');
    const target = document.querySelector<HTMLElement>('[data-testid="row-hover-target"]');
    expect(host).not.toBeNull();
    expect(target).not.toBeNull();
    // WorkspaceHoverCard bypassed when revealsWithoutHover is true: row-hover-target is direct child of frame-host.
    expect(target?.parentElement).toBe(host);
    expect(states[states.length - 1]).toBe(false);

    await act(async () => {
      target?.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }),
      );
    });
    expect(states[states.length - 1]).toBe(false);

    await act(async () => {
      target?.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    });
    expect(states[states.length - 1]).toBe(true);

    // Touch leave must not clear an active mouse hover.
    await act(async () => {
      target?.dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, pointerType: "touch" }),
      );
    });
    expect(states[states.length - 1]).toBe(true);

    await act(async () => {
      target?.dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }),
      );
    });
    expect(states[states.length - 1]).toBe(false);
  });
});
