import { getWorkspaceStateBucketPriority } from "@getpaseo/protocol/agent-state-bucket";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import type { Agent, WorkspaceDescriptor } from "@/stores/session-store";
import { isWorkspaceRootAgent } from "@/subagents/policies";
import { deriveSidebarStateBucket } from "./sidebar-agent-state";

/**
 * One active root agent, as a sidebar row sees it.
 *
 * `enteredAt` is when the agent entered this status, not when it last changed. The reuse pass
 * below carries it forward for as long as `status` holds, so neither a running agent emitting a
 * frame every second nor a provider renaming the session restarts the clock.
 */
export interface WorkspaceAgentEntry {
  agentId: string;
  title: string | null;
  /** Immutable for the life of an agent, so the reuse pass below never has to compare it. */
  provider: AgentProvider;
  status: WorkspaceDescriptor["status"];
  enteredAt: Date;
}

/**
 * Every active root agent in recency order, with the most urgent agent's fields inlined
 * for the workspace row. Agent rows keep their recency order as urgency changes.
 */
export interface WorkspaceAgentActivity {
  agentId: string;
  status: WorkspaceDescriptor["status"];
  enteredAt: Date | null;
  agents: readonly WorkspaceAgentEntry[];
}

interface Candidate {
  entry: WorkspaceAgentEntry;
  /**
   * The agent's real timestamp, used only for ordering. Deliberately not `entry.enteredAt`: the
   * exposed `enteredAt` is the preserved status-entry time. Within one urgency level, the
   * row follows whichever agent moved most recently.
   */
  sortAt: number;
}

function workspaceAgentStatus(agent: Agent): Agent["status"] {
  if (agent.turn.phase !== "idle") return "running";
  return agent.status === "running" ? "idle" : agent.status;
}

function workspaceAgentCandidate(
  agent: Agent,
  agents: ReadonlyMap<string, Agent>,
): { workspaceId: string; candidate: Candidate } | null {
  const parentAgent = agent.parentAgentId ? agents.get(agent.parentAgentId) : undefined;
  if (
    agent.archivedAt ||
    agent.background ||
    !agent.workspaceId ||
    !isWorkspaceRootAgent(agent, parentAgent)
  ) {
    return null;
  }

  const enteredAt = agent.attentionTimestamp ?? agent.updatedAt;
  return {
    workspaceId: agent.workspaceId,
    candidate: {
      entry: {
        agentId: agent.id,
        title: agent.title,
        provider: agent.provider,
        status: deriveSidebarStateBucket({
          status: workspaceAgentStatus(agent),
          backgroundWork: agent.backgroundWork,
          waitingOn: agent.waitingOn,
          pendingPermissionCount: agent.pendingPermissions.length,
          requiresAttention: agent.requiresAttention,
          attentionReason: agent.attentionReason,
        }),
        enteredAt,
      },
      sortAt: enteredAt.getTime(),
    },
  };
}

export function buildWorkspaceAgentActivityIndex(
  agents: ReadonlyMap<string, Agent>,
  previous?: ReadonlyMap<string, WorkspaceAgentActivity>,
): Map<string, WorkspaceAgentActivity> {
  const candidatesByWorkspaceId = new Map<string, Candidate[]>();

  for (const agent of agents.values()) {
    const candidate = workspaceAgentCandidate(agent, agents);
    if (!candidate) continue;
    const existing = candidatesByWorkspaceId.get(candidate.workspaceId);
    if (existing) {
      existing.push(candidate.candidate);
    } else {
      candidatesByWorkspaceId.set(candidate.workspaceId, [candidate.candidate]);
    }
  }

  const activityByWorkspaceId = new Map<string, WorkspaceAgentActivity>();
  for (const [workspaceId, candidates] of candidatesByWorkspaceId) {
    // Ties break on id so two agents stamped in the same millisecond do not swap places between
    // renders, which would swap the workspace row's dot for no reason a user could see.
    candidates.sort((left, right) =>
      left.sortAt === right.sortAt
        ? left.entry.agentId.localeCompare(right.entry.agentId)
        : right.sortAt - left.sortAt,
    );

    const previousActivity = previous?.get(workspaceId);
    let nextAgents = reuseAgentEntries(
      candidates.map((candidate) => candidate.entry),
      previousActivity?.agents,
    );
    const newest = nextAgents[0];
    if (!newest) continue;
    let winner = nextAgents.reduce(
      (current, entry) =>
        getWorkspaceStateBucketPriority(entry.status) <
        getWorkspaceStateBucketPriority(current.status)
          ? entry
          : current,
      newest,
    );

    // A working agent bumps `updatedAt` on every usage update, so with two of them in one
    // workspace the latest one alternates. Only an attention event is a new entry time; an
    // `updatedAt` bump keeps the time the workspace entered this status.
    if (
      previousActivity?.status === winner.status &&
      previousActivity.agentId !== winner.agentId &&
      !agents.get(winner.agentId)?.attentionTimestamp
    ) {
      winner = { ...winner, enteredAt: previousActivity.enteredAt ?? winner.enteredAt };
      nextAgents = nextAgents.map((entry) => (entry.agentId === winner.agentId ? winner : entry));
    }

    const nextActivity: WorkspaceAgentActivity = {
      agentId: winner.agentId,
      status: winner.status,
      enteredAt: winner.enteredAt,
      agents: nextAgents,
    };
    activityByWorkspaceId.set(
      workspaceId,
      previousActivity && areActivitiesIdentical(previousActivity, nextActivity)
        ? previousActivity
        : nextActivity,
    );
  }

  if (previous && areWorkspaceAgentActivityIndexesIdentical(previous, activityByWorkspaceId)) {
    return previous instanceof Map ? previous : new Map(previous);
  }
  return activityByWorkspaceId;
}

/**
 * Swap every unchanged entry back to the object the last build produced, and return the previous
 * array itself when nothing moved. Callers compare `agents` with `Object.is`
 * (`areSidebarWorkspaceEntriesEqual`), so the array reference is what decides whether a workspace
 * row re-renders.
 *
 * The memory is one rebuild deep, on purpose. An agent missing from `previous` is stamped fresh,
 * so archiving an agent and restoring it restarts its clock — it left the sidebar and came back,
 * and preserving the old time would need history this index deliberately does not keep. The test
 * named for unarchiving pins that, so it reads as a decision rather than an oversight.
 *
 * The only other caller builds without a `previous` at all (`session-store.ts:808`), and that one
 * is a cold restore guarded on there being no session yet — there are no clocks to carry.
 */
function reuseAgentEntries(
  next: WorkspaceAgentEntry[],
  previous: readonly WorkspaceAgentEntry[] | undefined,
): readonly WorkspaceAgentEntry[] {
  if (!previous || previous.length === 0) {
    return next;
  }

  const previousById = new Map(previous.map((entry) => [entry.agentId, entry]));
  let identical = next.length === previous.length;
  for (let index = 0; index < next.length; index += 1) {
    const entry = next[index];
    if (!entry) continue;
    const previousEntry = previousById.get(entry.agentId);
    if (previousEntry && previousEntry.status === entry.status) {
      // The status is what `enteredAt` is timing, so it alone decides whether the clock keeps
      // running. A title changes while an agent works — providers name a session from its first
      // turn — and letting that restart the clock would push the winner's `statusEnteredAt`, and
      // with it the row's "Last activity" stamp, forward on a rename.
      next[index] =
        previousEntry.title === entry.title
          ? previousEntry
          : { ...entry, enteredAt: previousEntry.enteredAt };
    }
    if (next[index] !== previous[index]) {
      identical = false;
    }
  }

  return identical ? previous : next;
}

function areActivitiesIdentical(
  previous: WorkspaceAgentActivity,
  next: WorkspaceAgentActivity,
): boolean {
  return (
    previous.agents === next.agents &&
    previous.agentId === next.agentId &&
    previous.status === next.status
  );
}

function areWorkspaceAgentActivityIndexesIdentical(
  previous: ReadonlyMap<string, WorkspaceAgentActivity>,
  next: ReadonlyMap<string, WorkspaceAgentActivity>,
): boolean {
  if (previous.size !== next.size) {
    return false;
  }
  for (const [workspaceId, activity] of next) {
    if (previous.get(workspaceId) !== activity) {
      return false;
    }
  }
  return true;
}
