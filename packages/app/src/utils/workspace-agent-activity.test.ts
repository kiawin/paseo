import { describe, expect, it } from "vitest";
import type { Agent } from "@/stores/session-store";
import { buildWorkspaceAgentActivityIndex } from "./workspace-agent-activity";

function agent(input: {
  id: string;
  workspaceId?: string;
  status?: Agent["status"];
  turn?: Agent["turn"];
  updatedAt: string;
  attentionTimestamp?: string | null;
  requiresAttention?: boolean;
  attentionReason?: Agent["attentionReason"];
  pendingPermissionCount?: number;
  waitingOn?: number;
  archivedAt?: string | null;
  parentAgentId?: string | null;
  background?: boolean;
  title?: string | null;
}): Agent {
  return {
    serverId: "host-a",
    id: input.id,
    provider: "codex",
    status: input.status ?? "idle",
    waitingOn: input.waitingOn,
    turn:
      input.turn ??
      (input.status === "running"
        ? {
            phase: "open",
            turnId: "turn-1",
            startedAt: null,
            cancellationRequestId: null,
          }
        : { phase: "idle", cancellationRequestId: null }),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date(input.updatedAt),
    lastUserMessageAt: null,
    lastActivityAt: new Date(input.updatedAt),
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    },
    currentModeId: null,
    availableModes: [],
    pendingPermissions: Array.from({ length: input.pendingPermissionCount ?? 0 }, (_, index) => ({
      id: `permission-${index}`,
      provider: "codex",
      name: "shell",
      kind: "tool",
      input: {},
    })),
    persistence: null,
    title: input.title ?? null,
    cwd: "/repo",
    workspaceId: input.workspaceId,
    model: null,
    requiresAttention: input.requiresAttention,
    attentionReason: input.attentionReason,
    attentionTimestamp: input.attentionTimestamp ? new Date(input.attentionTimestamp) : null,
    archivedAt: input.archivedAt ? new Date(input.archivedAt) : null,
    parentAgentId: input.parentAgentId ?? null,
    background: input.background ?? false,
    labels: {},
  };
}

describe("workspace agent activity index", () => {
  it("uses turn liveness for running while preserving protocol lifecycle states", () => {
    const result = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "open",
          agent({
            id: "open",
            workspaceId: "workspace-open",
            status: "idle",
            turn: {
              phase: "open",
              turnId: null,
              startedAt: null,
              cancellationRequestId: null,
            },
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
        ],
        [
          "idle-error",
          agent({
            id: "idle-error",
            workspaceId: "workspace-error",
            status: "error",
            turn: { phase: "idle", cancellationRequestId: null },
            requiresAttention: true,
            attentionReason: "error",
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
        ],
      ]),
    );

    expect(result.get("workspace-open")?.status).toBe("running");
    expect(result.get("workspace-error")?.status).toBe("failed");
  });

  it("shows an agent waiting only on agents it started as waiting", () => {
    const result = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "lead",
          agent({
            id: "lead",
            workspaceId: "workspace-lead",
            status: "idle",
            waitingOn: 3,
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
        ],
      ]),
    );

    expect(result.get("workspace-lead")?.status).toBe("waiting");
  });

  it("derives activity for each workspace", () => {
    const index = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "older",
          agent({
            id: "older",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
        [
          "permission",
          agent({
            id: "permission",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:01:00.000Z",
            pendingPermissionCount: 1,
          }),
        ],
        [
          "attention",
          agent({
            id: "attention",
            workspaceId: "workspace-b",
            updatedAt: "2026-06-01T10:00:00.000Z",
            attentionTimestamp: "2026-06-01T10:02:00.000Z",
            requiresAttention: true,
            attentionReason: "finished",
          }),
        ],
      ]),
    );

    expect(index).toEqual(
      new Map([
        [
          "workspace-a",
          {
            agentId: "permission",
            status: "needs_input",
            enteredAt: new Date("2026-06-01T10:01:00.000Z"),
            agents: [
              {
                agentId: "permission",
                title: null,
                provider: "codex",
                status: "needs_input",
                enteredAt: new Date("2026-06-01T10:01:00.000Z"),
              },
              {
                agentId: "older",
                title: null,
                provider: "codex",
                status: "running",
                enteredAt: new Date("2026-06-01T10:00:00.000Z"),
              },
            ],
          },
        ],
        [
          "workspace-b",
          {
            agentId: "attention",
            status: "attention",
            enteredAt: new Date("2026-06-01T10:02:00.000Z"),
            agents: [
              {
                agentId: "attention",
                title: null,
                provider: "codex",
                status: "attention",
                enteredAt: new Date("2026-06-01T10:02:00.000Z"),
              },
            ],
          },
        ],
      ]),
    );
  });

  it("keeps an older permission request over a newer running root", () => {
    const permission = agent({
      id: "permission",
      workspaceId: "workspace-a",
      updatedAt: "2026-06-01T10:00:00.000Z",
      pendingPermissionCount: 1,
    });
    const running = agent({
      id: "running",
      workspaceId: "workspace-a",
      status: "running",
      updatedAt: "2026-06-01T10:05:00.000Z",
    });

    for (const agents of [
      [permission, running],
      [running, permission],
    ]) {
      const index = buildWorkspaceAgentActivityIndex(
        new Map(agents.map((item) => [item.id, item])),
      );
      expect(index.get("workspace-a")).toEqual({
        agentId: "permission",
        status: "needs_input",
        enteredAt: new Date("2026-06-01T10:00:00.000Z"),
        agents: [
          {
            agentId: "running",
            title: null,
            provider: "codex",
            status: "running",
            enteredAt: new Date("2026-06-01T10:05:00.000Z"),
          },
          {
            agentId: "permission",
            title: null,
            provider: "codex",
            status: "needs_input",
            enteredAt: new Date("2026-06-01T10:00:00.000Z"),
          },
        ],
      });
    }
  });

  it("prefers a running root over a newer unread finish, matching the daemon order", () => {
    const running = agent({
      id: "running",
      workspaceId: "workspace-a",
      status: "running",
      updatedAt: "2026-06-01T10:00:00.000Z",
    });
    const finished = agent({
      id: "finished",
      workspaceId: "workspace-a",
      updatedAt: "2026-06-01T10:05:00.000Z",
      requiresAttention: true,
      attentionReason: "finished",
      attentionTimestamp: "2026-06-01T10:05:00.000Z",
    });

    for (const agents of [
      [running, finished],
      [finished, running],
    ]) {
      const index = buildWorkspaceAgentActivityIndex(
        new Map(agents.map((item) => [item.id, item])),
      );
      expect(index.get("workspace-a")).toEqual({
        agentId: "running",
        status: "running",
        enteredAt: new Date("2026-06-01T10:00:00.000Z"),
        agents: [
          {
            agentId: "finished",
            title: null,
            provider: "codex",
            status: "attention",
            enteredAt: new Date("2026-06-01T10:05:00.000Z"),
          },
          {
            agentId: "running",
            title: null,
            provider: "codex",
            status: "running",
            enteredAt: new Date("2026-06-01T10:00:00.000Z"),
          },
        ],
      });
    }
  });

  it("chooses the most recent activity when root statuses have equal urgency", () => {
    const older = agent({
      id: "older",
      workspaceId: "workspace-a",
      status: "running",
      updatedAt: "2026-06-01T10:00:00.000Z",
    });
    const newer = agent({
      id: "newer",
      workspaceId: "workspace-a",
      status: "running",
      updatedAt: "2026-06-01T10:05:00.000Z",
    });

    for (const agents of [
      [older, newer],
      [newer, older],
    ]) {
      const index = buildWorkspaceAgentActivityIndex(
        new Map(agents.map((item) => [item.id, item])),
      );
      expect(index.get("workspace-a")?.agentId).toBe("newer");
    }
  });

  it("does not let a running background agent change root workspace activity", () => {
    const index = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({ id: "root", workspaceId: "workspace-a", updatedAt: "2026-06-01T10:00:00.000Z" }),
        ],
        [
          "classifier",
          agent({
            id: "classifier",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:05:00.000Z",
            background: true,
          }),
        ],
      ]),
    );

    expect(index.get("workspace-a")).toEqual({
      agentId: "root",
      status: "done",
      enteredAt: new Date("2026-06-01T10:00:00.000Z"),
      agents: [
        {
          agentId: "root",
          title: null,
          provider: "codex",
          status: "done",
          enteredAt: new Date("2026-06-01T10:00:00.000Z"),
        },
      ],
    });
  });

  it("does not let archived or child agents change root workspace activity", () => {
    const index = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
        [
          "child",
          agent({
            id: "child",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:03:00.000Z",
            pendingPermissionCount: 1,
            parentAgentId: "root",
          }),
        ],
        [
          "archived",
          agent({
            id: "archived",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:04:00.000Z",
            requiresAttention: true,
            attentionReason: "error",
            archivedAt: "2026-06-01T10:04:00.000Z",
          }),
        ],
      ]),
    );

    expect(index.get("workspace-a")).toEqual({
      agentId: "root",
      status: "running",
      enteredAt: new Date("2026-06-01T10:00:00.000Z"),
      agents: [
        {
          agentId: "root",
          title: null,
          provider: "codex",
          status: "running",
          enteredAt: new Date("2026-06-01T10:00:00.000Z"),
        },
      ],
    });
  });

  it("treats a cross-workspace subagent as activity in its own workspace", () => {
    const index = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "parent",
          agent({
            id: "parent",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
        [
          "child",
          agent({
            id: "child",
            workspaceId: "workspace-b",
            status: "running",
            updatedAt: "2026-06-01T10:03:00.000Z",
            parentAgentId: "parent",
          }),
        ],
      ]),
    );

    expect(index).toEqual(
      new Map([
        [
          "workspace-a",
          {
            agentId: "parent",
            status: "done",
            enteredAt: new Date("2026-06-01T10:00:00.000Z"),
            agents: [
              {
                agentId: "parent",
                title: null,
                provider: "codex",
                status: "done",
                enteredAt: new Date("2026-06-01T10:00:00.000Z"),
              },
            ],
          },
        ],
        [
          "workspace-b",
          {
            agentId: "child",
            status: "running",
            enteredAt: new Date("2026-06-01T10:03:00.000Z"),
            agents: [
              {
                agentId: "child",
                title: null,
                provider: "codex",
                status: "running",
                enteredAt: new Date("2026-06-01T10:03:00.000Z"),
              },
            ],
          },
        ],
      ]),
    );
  });

  it("preserves the activity index while the same agent remains in the same status", () => {
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
      ]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:05:00.000Z",
          }),
        ],
      ]),
      previous,
    );

    expect(next).toBe(previous);
    expect(next.get("workspace-a")?.enteredAt).toEqual(new Date("2026-06-01T10:00:00.000Z"));
  });

  it("keeps the entry time while another agent in the same status becomes the latest", () => {
    const running = (id: string, updatedAt: string) =>
      agent({ id, workspaceId: "workspace-a", status: "running", updatedAt });
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([
        ["first", running("first", "2026-06-01T10:00:00.000Z")],
        ["second", running("second", "2026-06-01T10:01:00.000Z")],
      ]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        ["first", running("first", "2026-06-01T10:02:00.000Z")],
        ["second", running("second", "2026-06-01T10:01:00.000Z")],
      ]),
      previous,
    );

    expect(next.get("workspace-a")).toEqual({
      agentId: "first",
      status: "running",
      enteredAt: new Date("2026-06-01T10:01:00.000Z"),
      agents: [
        {
          agentId: "first",
          title: null,
          provider: "codex",
          status: "running",
          enteredAt: new Date("2026-06-01T10:01:00.000Z"),
        },
        {
          agentId: "second",
          title: null,
          provider: "codex",
          status: "running",
          enteredAt: new Date("2026-06-01T10:01:00.000Z"),
        },
      ],
    });
  });

  it("records a new entry time when another agent raises attention in the same status", () => {
    const attention = (id: string, at: string) =>
      agent({
        id,
        workspaceId: "workspace-a",
        updatedAt: at,
        attentionTimestamp: at,
        requiresAttention: true,
        attentionReason: "finished",
      });
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([["first", attention("first", "2026-06-01T10:00:00.000Z")]]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        ["first", attention("first", "2026-06-01T10:00:00.000Z")],
        ["second", attention("second", "2026-06-01T10:05:00.000Z")],
      ]),
      previous,
    );

    expect(previous.get("workspace-a")?.status).toBe("attention");
    expect(next.get("workspace-a")).toEqual({
      agentId: "second",
      status: "attention",
      enteredAt: new Date("2026-06-01T10:05:00.000Z"),
      agents: [
        {
          agentId: "second",
          title: null,
          provider: "codex",
          status: "attention",
          enteredAt: new Date("2026-06-01T10:05:00.000Z"),
        },
        {
          agentId: "first",
          title: null,
          provider: "codex",
          status: "attention",
          enteredAt: new Date("2026-06-01T10:00:00.000Z"),
        },
      ],
    });
  });

  it("records a new entry time when an agent changes status", () => {
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
      ]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "idle",
            updatedAt: "2026-06-01T10:05:00.000Z",
            pendingPermissionCount: 1,
          }),
        ],
      ]),
      previous,
    );

    expect(next).not.toBe(previous);
    expect(next.get("workspace-a")).toEqual({
      agentId: "root",
      status: "needs_input",
      enteredAt: new Date("2026-06-01T10:05:00.000Z"),
      agents: [
        {
          agentId: "root",
          title: null,
          provider: "codex",
          status: "needs_input",
          enteredAt: new Date("2026-06-01T10:05:00.000Z"),
        },
      ],
    });
  });
  it("lists every active root agent in a workspace, most recently active first", () => {
    const index = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "middle",
          agent({
            id: "middle",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:01:00.000Z",
            title: "Port sidebar agent rows",
          }),
        ],
        [
          "oldest",
          agent({
            id: "oldest",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
        [
          "newest",
          agent({
            id: "newest",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:02:00.000Z",
            pendingPermissionCount: 1,
          }),
        ],
      ]),
    );

    const activity = index.get("workspace-a");
    expect(activity?.agents.map((entry) => entry.agentId)).toEqual(["newest", "middle", "oldest"]);
    expect(activity?.agentId).toBe("newest");
    expect(activity?.status).toBe("needs_input");
    expect(activity?.agents[1]?.title).toBe("Port sidebar agent rows");
  });

  it("orders agents stamped in the same millisecond by id so rows do not swap", () => {
    const build = () =>
      buildWorkspaceAgentActivityIndex(
        new Map([
          [
            "b",
            agent({ id: "b", workspaceId: "workspace-a", updatedAt: "2026-06-01T10:00:00.000Z" }),
          ],
          [
            "a",
            agent({ id: "a", workspaceId: "workspace-a", updatedAt: "2026-06-01T10:00:00.000Z" }),
          ],
        ]),
      );

    expect(
      build()
        .get("workspace-a")
        ?.agents.map((entry) => entry.agentId),
    ).toEqual(["a", "b"]);
    expect(build().get("workspace-a")?.agentId).toBe("a");
  });

  it("keeps the agent list reference while every agent holds its status", () => {
    const agents = new Map([
      [
        "root",
        agent({
          id: "root",
          workspaceId: "workspace-a",
          status: "running",
          updatedAt: "2026-06-01T10:00:00.000Z",
        }),
      ],
      [
        "second",
        agent({
          id: "second",
          workspaceId: "workspace-a",
          status: "running",
          updatedAt: "2026-06-01T10:01:00.000Z",
        }),
      ],
    ]);
    const previous = buildWorkspaceAgentActivityIndex(agents);
    const next = buildWorkspaceAgentActivityIndex(agents, previous);

    expect(next).toBe(previous);
    expect(next.get("workspace-a")?.agents).toBe(previous.get("workspace-a")?.agents);
  });

  it("holds each agent's entry time when a sibling changes status", () => {
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
        [
          "second",
          agent({
            id: "second",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:01:00.000Z",
          }),
        ],
      ]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:09:00.000Z",
          }),
        ],
        [
          "second",
          agent({
            id: "second",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:10:00.000Z",
            pendingPermissionCount: 1,
          }),
        ],
      ]),
      previous,
    );

    const agentsById = new Map(
      next.get("workspace-a")?.agents.map((entry) => [entry.agentId, entry]) ?? [],
    );
    // "second" moved, so its clock restarts; "root" did not, so it keeps the original.
    expect(agentsById.get("second")?.status).toBe("needs_input");
    expect(agentsById.get("second")?.enteredAt).toEqual(new Date("2026-06-01T10:10:00.000Z"));
    expect(agentsById.get("root")?.enteredAt).toEqual(new Date("2026-06-01T10:00:00.000Z"));
    // The workspace row follows the more urgent agent.
    expect(next.get("workspace-a")?.enteredAt).toEqual(new Date("2026-06-01T10:10:00.000Z"));
  });

  it("holds the status clock when only the agent title changes", () => {
    const previous = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:00:00.000Z",
            title: null,
          }),
        ],
      ]),
    );

    const next = buildWorkspaceAgentActivityIndex(
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt: "2026-06-01T10:30:00.000Z",
            title: "Rebase onto upstream main",
          }),
        ],
      ]),
      previous,
    );

    expect(next).not.toBe(previous);
    expect(next.get("workspace-a")?.agents[0]?.title).toBe("Rebase onto upstream main");
    // Providers name a session from its first turn. That rename must not restart the clock, or the
    // row's "Last activity" stamp jumps forward for a status the agent never re-entered.
    expect(next.get("workspace-a")?.agents[0]?.enteredAt).toEqual(
      new Date("2026-06-01T10:00:00.000Z"),
    );
    expect(next.get("workspace-a")?.enteredAt).toEqual(new Date("2026-06-01T10:00:00.000Z"));
  });

  it("restarts the clock for an agent that was archived and restored", () => {
    const running = (updatedAt: string, archivedAt?: string) =>
      new Map([
        [
          "root",
          agent({
            id: "root",
            workspaceId: "workspace-a",
            status: "running",
            updatedAt,
            archivedAt,
          }),
        ],
        [
          "second",
          agent({
            id: "second",
            workspaceId: "workspace-a",
            updatedAt: "2026-06-01T10:00:00.000Z",
          }),
        ],
      ]);

    const first = buildWorkspaceAgentActivityIndex(running("2026-06-01T10:00:00.000Z"));
    // Archived agents leave the index entirely.
    const archived = buildWorkspaceAgentActivityIndex(
      running("2026-06-01T10:05:00.000Z", "2026-06-01T10:05:00.000Z"),
      first,
    );
    expect(archived.get("workspace-a")?.agents.map((entry) => entry.agentId)).toEqual(["second"]);

    const restored = buildWorkspaceAgentActivityIndex(
      running("2026-06-01T10:30:00.000Z"),
      archived,
    );
    const root = restored.get("workspace-a")?.agents.find((entry) => entry.agentId === "root");
    // Deliberate: the reuse pass only remembers the previous build, so an agent that left the
    // sidebar and came back is stamped fresh rather than resuming a clock nothing was tracking.
    expect(root?.enteredAt).toEqual(new Date("2026-06-01T10:30:00.000Z"));
  });
});
