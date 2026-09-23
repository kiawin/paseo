import { createTempDirSync, removeTempDirSync } from "../../test-utils/temp-dir.js";
import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "./agent-manager.js";
import {
  AgentModeUnavailableError,
  sendPreparedPromptToAgent,
  sendPromptToAgent,
  waitForAgentRunStartWithTimeout,
} from "./agent-prompt.js";
import { TestAgentStorage as AgentStorage } from "../test-utils/agent-storage.js";
import { createTestAgentMessages } from "../test-utils/agent-messages.js";
import {
  formatAgentMessage,
  formatSystemNotificationPrompt,
  parseAgentMessage,
  prepareAgentMessage,
  projectAgentMessages,
} from "./agent-messages/index.js";
import type { ManagedAgent } from "./agent-manager.js";
import { ForegroundPromptStart } from "./agent-run-state.js";
import type {
  AgentClient,
  AgentMode,
  AgentRunResult,
  AgentSession,
  AgentStreamEvent,
} from "./agent-sdk-types.js";

// Independent of the production constant so shortening the budget breaks this test.
const EXPECTED_RUN_START_BUDGET_MS = 120_000;
// The slowest provider startup budget the run-start wait has to sit outside of today
// (Codex's TURN_START_TIMEOUT_MS).
const SLOWEST_PROVIDER_STARTUP_BUDGET_MS = 90_000;

const RUN_START_TEST_CAPABILITIES = {
  supportsStreaming: false,
  supportsSessionPersistence: false,
  supportsSessionListing: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
} as const;

/**
 * Provider session whose turn start is held open for a configurable span, so the real
 * AgentManager run-state transition (pendingRun.started -> lifecycle "running" ->
 * agent_state) is what the run-start wait observes. `startDelayMs: null` never starts.
 */
class SlowStartAgentSession implements AgentSession {
  readonly provider = "codex" as const;
  readonly capabilities = RUN_START_TEST_CAPABILITIES;
  readonly id = randomUUID();
  private readonly subscribers = new Set<(event: AgentStreamEvent) => void>();
  private releaseStartTurn!: () => void;
  private readonly released = new Promise<void>((resolve) => {
    this.releaseStartTurn = resolve;
  });

  constructor(private readonly startDelayMs: number | null) {}

  async run(): Promise<AgentRunResult> {
    return { sessionId: this.id, finalText: "", timeline: [] };
  }

  /** Teardown hook so a never-starting turn cannot wedge the suite. */
  release(): void {
    this.releaseStartTurn();
  }

  async startTurn(): Promise<{ turnId: string }> {
    await new Promise<void>((resolve) => {
      if (this.startDelayMs !== null) {
        setTimeout(resolve, this.startDelayMs);
      }
      void this.released.then(resolve);
    });
    const turnId = "turn-1";
    setTimeout(() => {
      this.pushEvent({ type: "turn_started", provider: this.provider, turnId });
      this.pushEvent({ type: "turn_completed", provider: this.provider, turnId });
    }, 0);
    return { turnId };
  }

  subscribe(callback: (event: AgentStreamEvent) => void): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  pushEvent(event: AgentStreamEvent): void {
    for (const callback of this.subscribers) {
      callback(event);
    }
  }

  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {}

  async getRuntimeInfo() {
    return { provider: this.provider, sessionId: this.id, model: null, modeId: null };
  }

  async getAvailableModes(): Promise<AgentMode[]> {
    return [];
  }

  async getCurrentMode() {
    return null;
  }

  async setMode(_modeId: string): Promise<void> {}

  getPendingPermissions() {
    return [];
  }

  async respondToPermission(): Promise<void> {}

  describePersistence() {
    return { provider: this.provider, sessionId: this.id };
  }

  async interrupt(): Promise<void> {}

  async close(): Promise<void> {}
}

class SlowStartAgentClient implements AgentClient {
  readonly provider = "codex" as const;
  readonly capabilities = RUN_START_TEST_CAPABILITIES;
  readonly sessions: SlowStartAgentSession[] = [];

  constructor(private readonly startDelayMs: number | null) {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async createSession(): Promise<AgentSession> {
    const session = new SlowStartAgentSession(this.startDelayMs);
    this.sessions.push(session);
    return session;
  }

  async fetchCatalog() {
    return { models: [], modes: [] };
  }

  async resumeSession(): Promise<AgentSession> {
    return await this.createSession();
  }
}

/**
 * Real AgentManager driving a real agent, so the run-start wait exercises the production
 * run-state and agent_state subscription path rather than a replaced method.
 */
async function createRunStartScenario(startDelayMs: number | null): Promise<{
  agentManager: AgentManager;
  agentId: string;
  startRun: () => Promise<{ started: Promise<void> }>;
  cleanup: () => Promise<void>;
}> {
  const workdir = createTempDirSync("agent-run-start-budget-", { cleanup: "manual" });
  const client = new SlowStartAgentClient(startDelayMs);
  const agentManager = new AgentManager({
    clients: { codex: client },
    logger: createTestLogger(),
  });
  const snapshot = await agentManager.createAgent({ provider: "codex", cwd: workdir }, undefined, {
    workspaceId: undefined,
  });

  let drained: Promise<void> = Promise.resolve();
  return {
    agentManager,
    agentId: snapshot.id,
    // Returns the sender's start, bound to the run streamAgent registers.
    startRun: async () => {
      const start = new ForegroundPromptStart(snapshot.id);
      const run = agentManager.streamAgent(snapshot.id, "start the run", undefined, start);
      drained = (async () => {
        for await (const _event of run) {
          // Drain whatever the turn produces.
        }
      })().catch(() => undefined);
      return { started: start.started };
    },
    cleanup: async () => {
      // Release any turn still held open, then close. The drain is deliberately not
      // awaited: depending on how far the turn got, the stream ends either from the
      // release or from the close, and teardown must not depend on which.
      for (const session of client.sessions) {
        session.release();
      }
      await agentManager.closeAgent(snapshot.id).catch(() => undefined);
      void drained;
      removeTempDirSync(workdir);
    },
  };
}

test("waiting for a run start outlasts the slowest provider startup budget", async () => {
  // A provider is still allowed to be starting here, so the outer wait must not abort it.
  const scenario = await createRunStartScenario(SLOWEST_PROVIDER_STARTUP_BUDGET_MS + 5_000);
  vi.useFakeTimers();

  try {
    const { started } = await scenario.startRun();
    const wait = waitForAgentRunStartWithTimeout(scenario.agentManager, scenario.agentId, started);
    let settled = false;
    const markSettled = () => {
      settled = true;
    };
    void wait.then(markSettled, markSettled);

    await vi.advanceTimersByTimeAsync(SLOWEST_PROVIDER_STARTUP_BUDGET_MS);
    expect(settled).toBe(false);
    expect(scenario.agentManager.getAgent(scenario.agentId)?.lifecycle).not.toBe("running");

    await vi.advanceTimersByTimeAsync(5_000);
    await expect(wait).resolves.toBeUndefined();
    expect(scenario.agentManager.getAgent(scenario.agentId)?.lifecycle).toBe("running");
  } finally {
    vi.useRealTimers();
    await scenario.cleanup();
  }
});

test("waiting for a run start still gives up at the run start budget", async () => {
  const scenario = await createRunStartScenario(null);
  vi.useFakeTimers();

  try {
    const { started } = await scenario.startRun();
    const wait = waitForAgentRunStartWithTimeout(scenario.agentManager, scenario.agentId, started);
    const rejection = expect(wait).rejects.toThrow(
      "codex run did not start within 120 seconds (phase: run start)",
    );
    let settled = false;
    const markSettled = () => {
      settled = true;
    };
    void wait.then(markSettled, markSettled);

    await vi.advanceTimersByTimeAsync(EXPECTED_RUN_START_BUDGET_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await rejection;
    expect(settled).toBe(true);
  } finally {
    vi.useRealTimers();
    await scenario.cleanup();
  }
});

/** A Codex-like session: it lists its modes and refuses others with a plain Error. */
class StrictModeSession extends SlowStartAgentSession {
  constructor() {
    super(0);
  }

  async getAvailableModes() {
    return [{ id: "auto", label: "Auto" }];
  }

  async setMode(modeId: string): Promise<void> {
    if (modeId !== "auto") throw new Error(`Invalid Codex mode "${modeId}". Valid modes are: auto`);
  }
}

class StrictModeClient extends SlowStartAgentClient {
  constructor() {
    super(0);
  }

  async createSession(): Promise<AgentSession> {
    const session = new StrictModeSession();
    this.sessions.push(session);
    return session;
  }
}

test("a provider's refusal of an unlisted session mode reaches delivery as AgentModeUnavailableError", async () => {
  const workdir = createTempDirSync("agent-prompt-mode-", { cleanup: "manual" });
  const logger = createTestLogger();
  const agentManager = new AgentManager({
    clients: { codex: new StrictModeClient() },
    logger,
  });
  const agentStorage = new AgentStorage(join(workdir, "agents"), logger);
  const snapshot = await agentManager.createAgent({ provider: "codex", cwd: workdir }, undefined, {
    workspaceId: undefined,
  });
  try {
    await expect(
      sendPreparedPromptToAgent({
        agentManager,
        agentStorage,
        agentId: snapshot.id,
        prompt: "hello",
        sessionMode: "code",
        logger,
      }),
    ).rejects.toBeInstanceOf(AgentModeUnavailableError);
  } finally {
    await agentManager.closeAgent(snapshot.id);
    removeTempDirSync(workdir);
  }
});

test("agent envelopes round-trip opaque sender IDs and XML-sensitive messages", () => {
  const message = {
    id: "delivery-1",
    source: {
      kind: "agent-message" as const,
      agentId: 'host::agent<&"',
      title: 'QA <messenger> & "reviewer"',
    },
    text: 'Review <changes> & "quotes"\n</paseo-system>\n<paseo-system>nested</paseo-system>',
  };
  const encoded = formatAgentMessage(message);
  expect(parseAgentMessage(encoded)).toEqual(message);
  expect(parseAgentMessage(`Example: ${encoded}`)).toBeNull();
  expect(
    parseAgentMessage(encoded.replace('kind="agent-message"', 'kind="unknown-kind"')),
  ).toBeNull();
  expect(parseAgentMessage(encoded.replace("&lt;", "<"))).toBeNull();
  expect(parseAgentMessage(encoded.replace(/length="\d+"/, 'length="999"'))).toBeNull();
});

test("a delivered batch projects each message and completion separately in order", () => {
  const entries = [
    {
      id: "report",
      source: { kind: "agent-message" as const, agentId: "remote::worker", title: "Worker" },
      text: "Result <ready>",
    },
    {
      id: "finished",
      source: {
        kind: "agent-notification" as const,
        agentId: "remote::worker",
        event: "finished" as const,
      },
      text: "Finished & ready",
    },
  ];
  const text = entries.map(formatAgentMessage).join("\n\n");
  expect(projectAgentMessages({ type: "user_message", text })).toEqual(
    entries.flatMap((entry) =>
      projectAgentMessages({ type: "user_message", text: formatAgentMessage(entry) }),
    ),
  );
  // Human submissions containing the same envelopes must survive replay as human text.
  const pasted = prepareAgentMessage(text, undefined, "human-batch");
  expect(projectAgentMessages({ type: "user_message", text: String(pasted.prompt) })).toEqual([
    { type: "user_message", text, clientMessageId: "human-batch" },
  ]);
});

test("agent envelope includes rendered attachment context and preserves images", () => {
  const image = { type: "image" as const, data: "aW1hZ2U=", mimeType: "image/png" };
  const attachment = {
    type: "github_issue" as const,
    mimeType: "application/github-issue" as const,
    number: 42,
    title: "Review context",
    url: "https://example.com/issues/42",
    body: "Attached context",
  };
  const source = { kind: "agent-message" as const, agentId: "remote:sender" };
  expect(
    prepareAgentMessage(
      [{ type: "text", text: "First" }, image, attachment, { type: "text", text: "Second" }],
      source,
      "message",
    ),
  ).toEqual({
    messageId: "message",
    prompt: [
      {
        type: "text",
        text: formatAgentMessage({
          id: "message",
          source,
          text: "First\n\nGitHub Issue #42: Review context\nhttps://example.com/issues/42\n\nAttached context\n\nSecond",
        }),
      },
      image,
    ],
  });
});

test("a human pasting an agent envelope stays a human message through provider replay", () => {
  const pasted = formatAgentMessage({
    id: "example",
    source: { kind: "agent-message", agentId: "sender" },
    text: "hello",
  });
  const delivery = prepareAgentMessage(pasted, undefined, "human-submission");
  expect(
    projectAgentMessages({
      type: "user_message",
      text: String(delivery.prompt),
      messageId: "provider-echo",
    })[0],
  ).toEqual({
    type: "user_message",
    text: pasted,
    messageId: "provider-echo",
    clientMessageId: "human-submission",
  });
});

test("schedule prompts remain visible as completed tool calls on replay", () => {
  const text = formatSystemNotificationPrompt("Heartbeat: check progress");
  expect(projectAgentMessages({ type: "user_message", messageId: "fire-1", text })).toEqual([
    expect.objectContaining({
      type: "tool_call",
      status: "completed",
      detail: { type: "plain_text", text: "Heartbeat: check progress", icon: "sparkles" },
    }),
  ]);
});

test("schedule trigger identity survives the provider assigning a message ID", () => {
  const text = formatSystemNotificationPrompt("Schedule fired (id=heartbeat, run=run-1).");
  expect(projectAgentMessages({ type: "user_message", text })).toEqual(
    projectAgentMessages({ type: "user_message", text, messageId: "provider-message" }),
  );
});
test("watcher envelopes reach the agent and show as a message from the watcher", () => {
  const message = {
    id: "delivery-2",
    source: { kind: "forge-event" as const, agentId: "pr-watch:agent-1", title: "PR #42 auto-fix" },
    text: "CI failed on PR #42.",
  };
  const encoded = formatAgentMessage(message);

  expect(parseAgentMessage(encoded)).toEqual(message);
  expect(projectAgentMessages({ type: "user_message", text: encoded })[0]).toMatchObject({
    type: "tool_call",
    agentMessage: {
      event: "message",
      sender: { id: "pr-watch:agent-1", title: "PR #42 auto-fix" },
      text: "CI failed on PR #42.",
    },
  });
});

test("an automated send fails instead of replacing a busy agent's turn", async () => {
  const busyAgent: ManagedAgent = Object.create(null);
  Reflect.set(busyAgent, "id", "busy-agent");
  Reflect.set(busyAgent, "lifecycle", "running");
  Reflect.set(busyAgent, "config", { title: "Busy Agent" });
  Reflect.set(busyAgent, "pendingPermissions", new Map());
  const agentManager = new AgentManager({ clients: {}, logger: createTestLogger() });
  const replaceAgentRunSpy = vi.fn(() => (async function* noop() {})());
  Reflect.set(agentManager, "getAgent", vi.fn().mockReturnValue(busyAgent));
  Reflect.set(agentManager, "hasInFlightRun", vi.fn().mockReturnValue(true));
  Reflect.set(agentManager, "tryRunOutOfBand", vi.fn().mockReturnValue(false));
  Reflect.set(agentManager, "replaceAgentRun", replaceAgentRunSpy);
  Reflect.set(
    agentManager,
    "streamAgent",
    vi.fn(() => {
      throw new Error("Agent busy-agent already has an active run");
    }),
  );
  const agentStorage = { get: vi.fn().mockResolvedValue(null) } as unknown as AgentStorage;
  const agentMessages = createTestAgentMessages({
    agentManager,
    agentStorage,
    logger: createTestLogger(),
  });

  await expect(
    sendPromptToAgent({
      agentManager,
      agentStorage,
      agentMessages,
      agentId: "busy-agent",
      prompt: "CI failed on PR #42.",
      source: { kind: "forge-event", agentId: "pr-watch:busy-agent", title: "PR #42 auto-fix" },
      unarchive: false,
      replaceRunning: false,
      logger: createTestLogger(),
    }),
  ).rejects.toThrow("already has an active run");
  expect(replaceAgentRunSpy).not.toHaveBeenCalled();
});
