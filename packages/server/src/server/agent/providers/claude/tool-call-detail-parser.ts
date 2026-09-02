import { z } from "zod";

import type { ToolCallDetail } from "../../agent-sdk-types.js";
import {
  ToolEditInputSchema,
  ToolEditOutputSchema,
  ToolReadInputSchema,
  ToolReadOutputSchema,
  ToolSearchInputSchema,
  ToolGrepOutputSchema,
  ToolGlobOutputSchema,
  ToolShellInputSchema,
  ToolShellOutputSchema,
  ToolWebFetchInputSchema,
  ToolWebFetchOutputSchema,
  ToolWebSearchOutputSchema,
  ToolWriteInputSchema,
  ToolWriteOutputSchema,
  toEditToolDetail,
  toFetchToolDetail,
  toReadToolDetail,
  toSearchToolDetail,
  toShellToolDetail,
  toWriteToolDetail,
  toolDetailBranchByName,
  parseKnownToolDetail,
} from "../tool-call-detail-primitives.js";

const ClaudeGrepOutputSchema = z
  .union([
    ToolGrepOutputSchema,
    z
      .object({ output: z.string() })
      .passthrough()
      .transform(({ output }) => ({ numFiles: 0, filenames: [], content: output })),
  ])
  .nullable();

const ClaudeToolEnvelopeSchema = z
  .object({
    name: z.string().min(1),
    input: z.unknown().nullable(),
    output: z.unknown().nullable(),
  })
  .passthrough();

const ClaudeSpeakToolDetailSchema = z
  .object({
    name: z.literal("speak"),
    input: z
      .union([
        z.string().transform((text) => ({ text })),
        z.object({ text: z.string() }).passthrough(),
      ])
      .nullable(),
    output: z.unknown().nullable(),
  })
  .transform(({ input }) => {
    const text = input?.text?.trim() ?? "";
    if (!text) {
      return undefined;
    }
    return {
      type: "unknown",
      input: text,
      output: null,
    } satisfies ToolCallDetail;
  });

const ClaudeToolDetailPass2Schema = z.discriminatedUnion("name", [
  toolDetailBranchByName("Bash", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName("bash", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName("shell", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName(
    "exec_command",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    toShellToolDetail,
  ),
  toolDetailBranchByName("Read", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("read", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("read_file", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("view_file", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("Write", ToolWriteInputSchema, ToolWriteOutputSchema, toWriteToolDetail),
  toolDetailBranchByName("write", ToolWriteInputSchema, ToolWriteOutputSchema, toWriteToolDetail),
  toolDetailBranchByName(
    "write_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByName(
    "create_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByName("Edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("MultiEdit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("multi_edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName(
    "apply_patch",
    ToolEditInputSchema,
    ToolEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByName("apply_diff", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName(
    "str_replace_editor",
    ToolEditInputSchema,
    ToolEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByName(
    "WebSearch",
    ToolSearchInputSchema,
    ToolWebSearchOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "web_search" }),
  ),
  toolDetailBranchByName(
    "web_search",
    ToolSearchInputSchema,
    ToolWebSearchOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "web_search" }),
  ),
  toolDetailBranchByName("search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "search" }),
  ),
  toolDetailBranchByName("Grep", ToolSearchInputSchema, ClaudeGrepOutputSchema, (input, output) =>
    toSearchToolDetail({ input, output, toolName: "grep" }),
  ),
  toolDetailBranchByName("grep", ToolSearchInputSchema, ClaudeGrepOutputSchema, (input, output) =>
    toSearchToolDetail({ input, output, toolName: "grep" }),
  ),
  toolDetailBranchByName(
    "Glob",
    ToolSearchInputSchema,
    ToolGlobOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "glob" }),
  ),
  toolDetailBranchByName(
    "glob",
    ToolSearchInputSchema,
    ToolGlobOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "glob" }),
  ),
  toolDetailBranchByName(
    "WebFetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "web_fetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "WebFetchTool",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "web_fetch_tool",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "webfetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "Skill",
    z.object({ skill: z.string() }).passthrough(),
    z
      .union([
        z
          .object({ output: z.string() })
          .passthrough()
          .transform((value) => value.output),
        z.string(),
      ])
      .nullable(),
    (input, output) => {
      const skillName = input?.skill;
      if (!skillName) {
        return undefined;
      }
      return {
        type: "plain_text" as const,
        label: skillName,
        icon: "sparkles" as const,
        ...(output ? { text: output } : {}),
      } satisfies ToolCallDetail;
    },
  ),
  // Claude Code's Artifact tool. `action` selects among publish / list / read / comments / …,
  // and only a publish produces a URL worth surfacing; a missing action means publish.
  //
  // The URL is scraped out of the result text rather than read from a field. The tool's result
  // shape is not part of any contract Paseo can pin, and the tool is withheld entirely unless
  // CLAUDE_CODE_ARTIFACT=1 (#3561), so there is no sample to code against. A URL match is the
  // one thing that is stable; no match falls through to the generic unknown card.
  toolDetailBranchByName(
    "Artifact",
    z
      .object({
        action: z.string().optional().nullable(),
        title: z.string().optional().nullable(),
        file_path: z.string().optional().nullable(),
      })
      .passthrough(),
    z
      .union([
        z.string(),
        z
          .object({ output: z.string() })
          .passthrough()
          .transform((value) => value.output),
      ])
      .nullable(),
    (input, output) => {
      const action = input?.action?.trim().toLowerCase();
      if (action && action !== "publish") return undefined;
      const url = firstHttpUrl(output);
      if (!url) return undefined;
      const filePath = input?.file_path?.trim();
      const title = input?.title?.trim() || fileTitle(filePath);
      return {
        type: "artifact" as const,
        url,
        ...(title ? { title } : {}),
        ...(filePath ? { filePath } : {}),
      } satisfies ToolCallDetail;
    },
  ),
  ClaudeSpeakToolDetailSchema,
]);

/** First absolute http(s) URL in a tool result, or null. Trailing punctuation is not part of it. */
function firstHttpUrl(text: string | null): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s<>"')\]]+/);
  if (!match) return null;
  const candidate = match[0].replace(/[.,;:]+$/, "");
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Publishes often arrive with no title: the tool tells the agent to name the page in its `<title>`
 * tag, so the parameter is usually absent, and a row named after the host ("claude.ai") tells the
 * reader nothing when several artifacts share one origin. This is what the timeline row shows and
 * what capture falls back to when it cannot read the file — extension stripped, whitespace
 * collapsed. Capture prefers the document's own `<title>`; the host fallback is last.
 */
function fileTitle(raw: string | null | undefined): string | undefined {
  const base = raw?.split(/[\\/]/).pop()?.trim();
  if (!base) return undefined;
  const stem = base.replace(/\.[^./\\]+$/, "").trim() || base;
  return stem.replace(/\s+/g, " ") || undefined;
}

const ClaudeQuestionResultSchema = z.object({
  questions: z.array(z.object({ question: z.string().min(1) })),
  answers: z.record(z.string(), z.string()),
});

function deriveClaudeQuestionDetail(result: unknown): ToolCallDetail | undefined {
  const parsed = ClaudeQuestionResultSchema.safeParse(result);
  if (!parsed.success) return undefined;

  const { questions, answers } = parsed.data;
  const answered = questions.flatMap(({ question }) => {
    const answer = answers[question];
    return typeof answer === "string" && answer.trim() ? [{ question, answer }] : [];
  });
  const first = answered[0];
  if (!first) return undefined;

  return {
    type: "plain_text",
    label: first.question,
    text: answered.map(({ question, answer }) => `${question}\n${answer}`).join("\n\n"),
  };
}

export function deriveClaudeToolDetail({
  name,
  input,
  output,
  toolUseResult,
}: {
  name: string;
  input: unknown;
  output: unknown;
  toolUseResult: unknown;
}): ToolCallDetail {
  if (name === "AskUserQuestion" && toolUseResult !== undefined) {
    const detail = deriveClaudeQuestionDetail(toolUseResult);
    if (detail) return detail;
  }

  const structuredWebSearch =
    name === "WebSearch" || name === "web_search"
      ? ToolWebSearchOutputSchema.safeParse(toolUseResult)
      : undefined;

  const pass1 = ClaudeToolEnvelopeSchema.safeParse({
    name,
    input: input ?? null,
    output: structuredWebSearch?.success ? structuredWebSearch.data : (output ?? null),
  });
  if (!pass1.success) {
    return {
      type: "unknown",
      input: input ?? null,
      output: output ?? null,
    };
  }

  const detail = parseKnownToolDetail(ClaudeToolDetailPass2Schema, pass1.data);
  if (detail) {
    return detail;
  }

  return {
    type: "unknown",
    input: pass1.data.input,
    output: pass1.data.output,
  };
}
