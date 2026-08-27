import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import {
  type CollapsedProjectsState,
  mergePersistedCollapsedProjects,
  PersistedCollapsedProjectsSchema,
  serializeCollapsedProjects,
  setProjectCollapsed,
  toggleArchivedExpanded,
  togglePinnedCollapsed,
  toggleProjectCollapsed,
  toggleWorkspaceGroupCollapsed,
  toggleWorkspacesCollapsed,
  isAgentListExpanded,
  toggleAgentListExpanded,
} from "@/stores/sidebar-collapsed-sections-store/state";

function emptyState(): CollapsedProjectsState {
  return {
    collapsedProjectKeys: new Set(),
    collapsedWorkspaceGroupKeys: new Set(),
    collapsedPinned: false,
    collapsedWorkspaces: false,
    collapsedPlugins: false,
    expandedArchived: false,
    agentListOverrides: new Map(),
  };
}

describe("sidebar collapsed projects transitions", () => {
  it("tracks collapsed project keys as a Set", () => {
    let state = emptyState();

    state = setProjectCollapsed(state, "project-a", true);
    state = toggleProjectCollapsed(state, "project-b");
    state = toggleProjectCollapsed(state, "project-a");
    state = toggleWorkspaceGroupCollapsed(state, "running");

    expect(Array.from(state.collapsedProjectKeys)).toEqual(["project-b"]);
    expect(Array.from(state.collapsedWorkspaceGroupKeys)).toEqual(["running"]);
  });

  it("serializes collapsed project keys for preference storage", () => {
    const state: CollapsedProjectsState = {
      collapsedProjectKeys: new Set(["project-a", "project-b"]),
      collapsedWorkspaceGroupKeys: new Set(["running"]),
      collapsedPinned: true,
      collapsedWorkspaces: true,
      collapsedPlugins: false,
      expandedArchived: true,
      agentListOverrides: new Map(),
    };

    expect(serializeCollapsedProjects(state)).toEqual({
      collapsedProjectKeys: ["project-a", "project-b"],
      collapsedWorkspaceGroupKeys: ["running"],
      collapsedPinned: true,
      collapsedWorkspaces: true,
      collapsedPlugins: false,
      expandedArchived: true,
      agentListOverrides: {},
    });
  });

  it("toggles and restores the pinned section collapse flag", () => {
    const toggled = togglePinnedCollapsed(emptyState());
    expect(toggled.collapsedPinned).toBe(true);

    const restored = mergePersistedCollapsedProjects({ collapsedPinned: true }, emptyState());
    expect(restored.collapsedPinned).toBe(true);
  });

  it("toggles and restores the Workspaces section collapse flag", () => {
    expect(toggleWorkspacesCollapsed(emptyState()).collapsedWorkspaces).toBe(true);

    const restored = mergePersistedCollapsedProjects({ collapsedWorkspaces: true }, emptyState());
    expect(restored.collapsedWorkspaces).toBe(true);
  });

  it("starts with the archived group closed and remembers that it was opened", () => {
    expect(toggleArchivedExpanded(emptyState()).expandedArchived).toBe(true);

    const restored = mergePersistedCollapsedProjects({ expandedArchived: true }, emptyState());
    expect(restored.expandedArchived).toBe(true);
  });

  it("rejects the complete value when a persisted project key is invalid", () => {
    const restored = mergePersistedCollapsedProjects(
      { collapsedProjectKeys: ["project-a", "project-b", 42] },
      emptyState(),
    );

    expect(Array.from(restored.collapsedProjectKeys)).toEqual([]);
    expect(Array.from(restored.collapsedWorkspaceGroupKeys)).toEqual([]);
  });

  it("keeps the existing state object when persisted preferences do not change collapsed keys", () => {
    const currentState = emptyState();

    expect(mergePersistedCollapsedProjects(undefined, currentState)).toBe(currentState);
    expect(mergePersistedCollapsedProjects({}, currentState)).toBe(currentState);
    expect(mergePersistedCollapsedProjects({ collapsedProjectKeys: [] }, currentState)).toBe(
      currentState,
    );
  });
});

function storedCollapsedSections(state: Record<string, unknown>) {
  const values = new Map([["sidebar-collapsed-sections", JSON.stringify({ state, version: 0 })]]);
  const backing: StateStorage = {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => void values.set(name, value),
    removeItem: (name) => void values.delete(name),
  };
  return createValidatedPersistStorage(backing, PersistedCollapsedProjectsSchema);
}

async function restore(state: Record<string, unknown>): Promise<CollapsedProjectsState> {
  const stored = await storedCollapsedSections(state).getItem("sidebar-collapsed-sections");
  return mergePersistedCollapsedProjects(stored?.state, emptyState());
}

describe("sidebar collapsed sections across versions", () => {
  it("keeps what v0.20 saved: folded projects, status groups and Pinned", async () => {
    const restored = await restore({
      collapsedProjectKeys: ["project-a"],
      collapsedWorkspaceGroupKeys: ["done"],
      collapsedPinned: true,
    });

    expect(Array.from(restored.collapsedProjectKeys)).toEqual(["project-a"]);
    expect(Array.from(restored.collapsedWorkspaceGroupKeys)).toEqual(["done"]);
    expect(restored.collapsedPinned).toBe(true);
    expect(restored.collapsedWorkspaces).toBe(false);
    expect(restored.expandedArchived).toBe(false);
  });

  it("keeps it all when a newer build saved a section this build does not know", async () => {
    const restored = await restore({
      collapsedProjectKeys: ["project-a"],
      collapsedPinned: true,
      collapsedWorkspaces: true,
      expandedArchived: true,
      collapsedSectionFromANewerBuild: true,
    });

    expect(Array.from(restored.collapsedProjectKeys)).toEqual(["project-a"]);
    expect(restored.collapsedPinned).toBe(true);
    expect(restored.collapsedWorkspaces).toBe(true);
    expect(restored.expandedArchived).toBe(true);
  });
});

describe("sidebar agent list expansion", () => {
  it("reads the display preference until a workspace is toggled", () => {
    const state = emptyState();
    expect(isAgentListExpanded(state, "host-a:ws-1", false)).toBe(false);
    expect(isAgentListExpanded(state, "host-a:ws-1", true)).toBe(true);
  });

  it("stores an override only while it differs from the default", () => {
    const expanded = toggleAgentListExpanded(emptyState(), "host-a:ws-1", false);
    expect(isAgentListExpanded(expanded, "host-a:ws-1", false)).toBe(true);
    expect(expanded.agentListOverrides.get("host-a:ws-1")).toBe(true);

    // Back to the default: the override is dropped rather than pinned, so a later change to the
    // display preference still reaches this workspace.
    const collapsed = toggleAgentListExpanded(expanded, "host-a:ws-1", false);
    expect(collapsed.agentListOverrides.has("host-a:ws-1")).toBe(false);
    expect(isAgentListExpanded(collapsed, "host-a:ws-1", true)).toBe(true);
  });

  it("keeps overrides per workspace", () => {
    const state = toggleAgentListExpanded(emptyState(), "host-a:ws-1", false);
    expect(isAgentListExpanded(state, "host-a:ws-2", false)).toBe(false);
  });

  it("round-trips overrides through persistence", () => {
    const state = toggleAgentListExpanded(emptyState(), "host-a:ws-1", false);
    const restored = mergePersistedCollapsedProjects(
      serializeCollapsedProjects(state),
      emptyState(),
    );
    expect(isAgentListExpanded(restored, "host-a:ws-1", false)).toBe(true);
  });
});
