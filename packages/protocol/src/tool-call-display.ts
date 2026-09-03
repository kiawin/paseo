import type { McpToolIdentity, ToolCallTimelineItem } from "./agent-types.js";
import { buildPaseoToolDisplay } from "./paseo-tool-presentation/index.js";
import { stripCwdPrefix } from "./path-utils.js";
import { isSpeakToolName } from "./tool-name-normalization.js";

export type ToolCallDisplayInput = Pick<
  ToolCallTimelineItem,
  "name" | "status" | "error" | "metadata" | "detail"
> & {
  mcp?: McpToolIdentity;
  cwd?: string;
  /** Title of the agent a Paseo call targets, when the caller knows it. */
  targetAgentTitle?: string;
};

export interface ToolCallDisplayModel {
  displayName: string;
  summary?: string;
  errorText?: string;
}

interface DetailDisplay {
  displayName?: string;
  summary?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function humanizeToolName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return name;
  }
  if (/[:./]/.test(trimmed) || trimmed.includes("__")) {
    return trimmed;
  }

  return trimmed
    .replace(/[._-]+/g, " ")
    .split(" ")
    .filter((segment) => segment.length > 0)
    .join(" ")
    .toLowerCase()
    .replace(/^./, (character) => character.toUpperCase());
}

function formatErrorText(error: unknown): string | undefined {
  if (error === null || error === undefined) {
    return undefined;
  }
  if (typeof error === "string") {
    return error;
  }
  if (isRecord(error) && typeof error.content === "string") {
    return error.content;
  }
  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
}

function buildFilePathDisplay(
  displayName: string,
  filePath: string,
  cwd: string | undefined,
): DetailDisplay {
  return {
    displayName,
    summary: stripCwdPrefix(filePath, cwd),
  };
}

function isPositiveInteger(value: number | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * Providers send `offset` as a 1-based start line and `limit` as a line count, so a bounded
 * read names its range and an open-ended one names only its start. Both are optional and
 * provider-supplied, so anything that is not a positive integer is dropped rather than shown.
 */
function buildReadRangeSuffix(offset: number | undefined, limit: number | undefined): string {
  const start = isPositiveInteger(offset) ? offset : 1;
  if (isPositiveInteger(limit)) {
    return ` (lines ${start}-${start + limit - 1})`;
  }
  if (isPositiveInteger(offset)) {
    return ` (from line ${offset})`;
  }
  return "";
}

function buildCanonicalDetailDisplay(input: ToolCallDisplayInput): DetailDisplay {
  switch (input.detail.type) {
    case "shell":
      return {
        displayName: "Shell",
        summary: input.detail.command,
      };
    case "read": {
      const display = buildFilePathDisplay("Read", input.detail.filePath, input.cwd);
      const range = buildReadRangeSuffix(input.detail.offset, input.detail.limit);
      return range ? { ...display, summary: `${display.summary}${range}` } : display;
    }
    case "edit":
      return buildFilePathDisplay("Edit", input.detail.filePath, input.cwd);
    case "write":
      return buildFilePathDisplay("Write", input.detail.filePath, input.cwd);
    case "search":
      return {
        displayName: "Search",
        summary: input.detail.query,
      };
    case "fetch":
      return {
        displayName: "Fetch",
        summary: input.detail.url,
      };
    case "worktree_setup":
      return {
        displayName: "Worktree setup",
        summary: input.detail.branchName,
      };
    case "sub_agent":
      return {
        displayName: readString(input.detail.subAgentType) ?? "Task",
        summary: readString(input.detail.description),
      };
    case "plain_text":
      return {
        summary: input.detail.label,
      };
    case "plan":
      return {
        displayName: "Plan",
      };
    case "artifact":
      return {
        displayName: "Artifact",
        summary: readString(input.detail.title) ?? input.detail.url,
      };
    case "unknown":
      return {};
    default: {
      // A newer daemon can name a detail type this build has never heard of, and the protocol
      // requires the older client to keep rendering rather than take the transcript down with
      // it. The never binding makes a case missing from *this* build a compile error, so this
      // fallback only ever catches a peer that is ahead of us.
      const exhaustiveCheck: never = input.detail;
      void exhaustiveCheck;
      return {};
    }
  }
}

function buildUnknownDetailOverride(input: ToolCallDisplayInput): DetailDisplay {
  const lowerName = input.name.trim().toLowerCase();
  if (input.detail.type === "unknown" && lowerName === "task") {
    return {
      displayName: "Task",
      summary: isRecord(input.metadata) ? readString(input.metadata.subAgentActivity) : undefined,
    };
  }
  if (input.detail.type === "unknown" && lowerName === "thinking") {
    return {
      displayName: "Thinking",
    };
  }
  if (lowerName === "terminal") {
    return {
      displayName: "Terminal",
      summary: input.detail.type === "plain_text" ? readString(input.detail.label) : undefined,
    };
  }
  return {};
}

/** The label for a call that no catalog entry or detail names. */
function buildToolName(name: string, mcp: McpToolIdentity | undefined): string {
  // Speak is Paseo's voice tool and reads as its own action on every provider.
  if (mcp && !isSpeakToolName(mcp.tool)) {
    return `${mcp.server}.${mcp.tool}`;
  }
  return humanizeToolName(name);
}

export function buildToolCallDisplayModel(input: ToolCallDisplayInput): ToolCallDisplayModel {
  const errorText = input.status === "failed" ? formatErrorText(input.error) : undefined;
  const paseoDisplay = buildPaseoToolDisplay({
    toolName: input.name,
    mcp: input.mcp,
    detail: input.detail,
    targetAgentTitle: input.targetAgentTitle,
  });
  if (paseoDisplay) {
    return {
      displayName: paseoDisplay.displayName,
      ...(paseoDisplay.summary ? { summary: paseoDisplay.summary } : {}),
      ...(errorText ? { errorText } : {}),
    };
  }
  const canonicalDisplay = buildCanonicalDetailDisplay(input);
  const unknownDetailOverride = buildUnknownDetailOverride(input);
  const displayName =
    unknownDetailOverride.displayName ??
    canonicalDisplay.displayName ??
    buildToolName(input.name, input.mcp);
  const summary = unknownDetailOverride.summary ?? canonicalDisplay.summary;

  return {
    displayName,
    ...(summary ? { summary } : {}),
    ...(errorText ? { errorText } : {}),
  };
}
