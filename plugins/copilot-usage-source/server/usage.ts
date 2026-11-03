import type { UsageInput } from "../shared/input.js";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  balanceToneFromRemaining,
  unavailable,
  usedPctOf,
  windowFromUsedPct,
  type UsageAccount,
  type UsageBalance,
  type UsageDetail,
  type UsageReport,
  type UsageScope,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";
import { extractGithubComOAuthToken } from "./hosts-yml.js";

const ApiOptionalStringSchema = z.preprocess(
  (value) => (value == null ? undefined : value),
  z.coerce.string().optional(),
);

const ApiOptionalNumberSchema = z.preprocess(
  (value) => (value == null ? undefined : value),
  z.number().finite().optional(),
);

const ApiOptionalBooleanSchema = z.preprocess(
  (value) => (value == null ? undefined : value),
  z.boolean().optional(),
);

const QuotaSnapshotSchema = z.object({
  has_quota: ApiOptionalBooleanSchema,
  unlimited: ApiOptionalBooleanSchema,
  entitlement: ApiOptionalNumberSchema,
  remaining: ApiOptionalNumberSchema,
  percent_remaining: ApiOptionalNumberSchema,
  credits_used: ApiOptionalNumberSchema,
  overage_permitted: ApiOptionalBooleanSchema,
  overage_count: ApiOptionalNumberSchema,
  token_based_billing: ApiOptionalBooleanSchema,
});
type QuotaSnapshot = z.infer<typeof QuotaSnapshotSchema>;

const CopilotUsageResponseSchema = z.object({
  copilot_plan: ApiOptionalStringSchema,
  quota_reset_date: ApiOptionalStringSchema,
  quota_reset_date_utc: ApiOptionalStringSchema,
  token_based_billing: ApiOptionalBooleanSchema,
  // Each snapshot is parsed on its own so one malformed quota cannot hide the others.
  quota_snapshots: z.record(z.string(), z.unknown()).nullish(),
});

// The quota IDs Copilot reports. Premium requests are the metered quota; chat and completions
// are unlimited on paid plans and only shown when they are capped or carry usage.
const QUOTAS = [
  { id: "premium_interactions", label: "Premium requests", shortLabel: "prem", summary: true },
  { id: "chat", label: "Chat credits", shortLabel: "chat", summary: false },
  { id: "completions", label: "Inline completions", shortLabel: "comp", summary: false },
] as const;

const TOKEN_ENV_KEYS = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] as const;

// GitHub's published rate for every plan; see
// https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing. This is the list
// value of the credits used, not a bill: Business and Enterprise seats draw from an org-wide
// included pool first, and this endpoint does not report that pool.
const USD_PER_AI_CREDIT = 0.01;

// macOS Keychain services holding a GitHub login, in Copilot CLI's order: its own
// `copilot login` entry (a raw token), then the GitHub CLI's (go-keyring, often prefixed). The
// service is the input's locator.
const KEYCHAIN_SERVICES = ["copilot-cli", "gh:github.com"] as const;
const KEYCHAIN_TIMEOUT_MS = 2_000;
const execFileAsync = promisify(execFile);

export type SecurityCommandRunner = (args: string[]) => Promise<string | null>;

export interface CopilotUsageDiscoveryOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  runSecurity?: SecurityCommandRunner;
}

async function runSecurityCommand(args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("security", args, { timeout: KEYCHAIN_TIMEOUT_MS });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

// go-keyring stores values as-is, base64 behind "go-keyring-base64:", or hex behind
// "go-keyring-encoded:".
export function decodeKeyringValue(raw: string): string | undefined {
  let value = raw;
  if (raw.startsWith("go-keyring-base64:"))
    value = Buffer.from(raw.slice("go-keyring-base64:".length), "base64").toString("utf8");
  else if (raw.startsWith("go-keyring-encoded:"))
    value = Buffer.from(raw.slice("go-keyring-encoded:".length), "hex").toString("utf8");
  return value.trim() || undefined;
}

async function readToken(
  input: UsageInput,
  runSecurity: SecurityCommandRunner = runSecurityCommand,
): Promise<string | undefined> {
  if (input.store === "env") return process.env[input.locator];
  if (input.store === "keychain") {
    const raw = await runSecurity(["find-generic-password", "-s", input.locator, "-w"]);
    return raw ? decodeKeyringValue(raw) : undefined;
  }
  try {
    const raw = await fs.readFile(input.locator, "utf8");
    return extractGithubComOAuthToken(raw);
  } catch {
    return undefined;
  }
}

const OPENCODE_COPILOT_PROVIDERS = new Set(["github-copilot", "github-copilot-enterprise"]);

async function discoverFromEnv(
  env: NodeJS.ProcessEnv,
  options: {
    matchHostEnv?: boolean;
  } & CopilotUsageDiscoveryOptions = {},
): Promise<UsageAccount[]> {
  const {
    matchHostEnv = false,
    platform = process.platform,
    runSecurity = runSecurityCommand,
  } = options;
  const candidates: UsageInput[] = [];
  for (const locator of ["COPILOT_TOKEN", ...TOKEN_ENV_KEYS, "GITHUB_PAT"]) {
    const value = env[locator];
    if (value && (!matchHostEnv || value === process.env[locator]))
      candidates.push({ store: "env", locator });
  }
  candidates.push({ store: "file", locator: ghHostsPath(env) });
  if (platform === "darwin") candidates.push(...keychainInputs());
  for (const input of candidates)
    if (await readToken(input, runSecurity)) return [{ key: "default", input }];
  return [];
}

export async function discover(
  options: CopilotUsageDiscoveryOptions = {},
): Promise<UsageAccount[]> {
  const { env = process.env, ...discoveryOptions } = options;
  return discoverFromEnv(env, discoveryOptions);
}

export async function discoverSession(
  scope: Extract<UsageScope, { kind: "session" }>,
  options: Pick<CopilotUsageDiscoveryOptions, "platform" | "runSecurity"> = {},
): Promise<UsageAccount[]> {
  const modelProvider = scope.model?.includes("/") ? scope.model.split("/", 1)[0] : undefined;
  const matches =
    scope.provider === "copilot" ||
    (scope.provider === "opencode" && OPENCODE_COPILOT_PROVIDERS.has(modelProvider ?? ""));
  if (!matches) return [];
  return discoverFromEnv(scope.env, { ...options, matchHostEnv: true });
}

function keychainInputs(): UsageInput[] {
  return KEYCHAIN_SERVICES.map((locator) => ({ store: "keychain", locator }));
}

function ghHostsPath(env: NodeJS.ProcessEnv): string {
  if (env.GH_CONFIG_DIR) return join(env.GH_CONFIG_DIR, "hosts.yml");
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "gh", "hosts.yml");
  if (env.APPDATA) return join(env.APPDATA, "GitHub CLI", "hosts.yml");
  return join(env.HOME || env.USERPROFILE || homedir(), ".config", "gh", "hosts.yml");
}

export async function fetchUsage(
  input: UsageInput,
  fetchApi: typeof fetch = fetch,
  runSecurity: SecurityCommandRunner = runSecurityCommand,
): Promise<UsageReport> {
  const token = await readToken(input, runSecurity);
  if (!token) throw new Error("Copilot login store no longer exists");

  const res = await fetchApi("https://api.github.com/copilot_internal/user", {
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `token ${token}`,
      Accept: "application/json",
      "Editor-Version": "vscode/1.96.2",
      "Editor-Plugin-Version": "copilot-chat/0.26.7",
      "User-Agent": "GitHubCopilotChat/0.26.7",
      "X-Github-Api-Version": "2025-04-01",
    },
  });

  if (res.status === 401 || res.status === 403)
    return unavailable({ kind: "rejected", status: res.status });
  if (!res.ok) throw new Error(`Copilot usage API returned ${res.status}`);

  const resp = CopilotUsageResponseSchema.parse(await res.json());
  const { windows, balances, details } = quotaRows(resp);
  // Rows already show their reset; the date alone is only useful when there are no rows.
  if (resp.quota_reset_date && windows.length === 0 && balances.length === 0)
    details.unshift({ id: "reset", label: "Quota reset", value: resp.quota_reset_date });

  return {
    status: "available",
    planLabel: resp.copilot_plan || undefined,
    windows,
    balances,
    details,
  };
}

function quotaRows(resp: z.infer<typeof CopilotUsageResponseSchema>) {
  const resetsAt = resp.quota_reset_date_utc ?? resp.quota_reset_date ?? null;
  const windows: UsageWindow[] = [];
  const balances: UsageBalance[] = [];
  const details: UsageDetail[] = [];

  for (const quota of QUOTAS) {
    const parsed = QuotaSnapshotSchema.safeParse(resp.quota_snapshots?.[quota.id]);
    if (!parsed.success) continue;
    const snapshot = parsed.data;
    // GitHub also clears has_quota once a real allowance is used up.
    if (snapshot.has_quota === false && !snapshot.entitlement) continue;
    const balance = quotaBalance(quota, snapshot, resp.token_based_billing, resetsAt);
    if (!balance) continue;
    // A percent can show a capped window even when Copilot omits the counts.
    const hasCappedWindow =
      snapshot.unlimited !== true &&
      snapshot.entitlement !== 0 &&
      (balance.limit !== null || snapshot.percent_remaining !== undefined);
    if (hasCappedWindow)
      windows.push(
        windowFromUsedPct({
          id: quota.id,
          label: quota.label,
          shortLabel: quota.shortLabel,
          summary: quota.summary,
          utilizationPct:
            snapshot.percent_remaining !== undefined
              ? 100 - snapshot.percent_remaining
              : usedPctOf(balance.used, balance.limit),
          resetsAt,
          tone: balance.tone,
        }),
      );
    else if (balance.limit == null) balances.push(balance);
    if (quota.id === "premium_interactions") {
      details.push(...premiumDetails(balance, snapshot, hasCappedWindow));
    }
  }
  return { windows, balances, details };
}

function premiumDetails(
  balance: UsageBalance,
  snapshot: QuotaSnapshot,
  hasCappedWindow: boolean,
): UsageDetail[] {
  const details: UsageDetail[] = [];
  if (balance.unit === "credits" && typeof balance.used === "number")
    details.push({
      id: "credit_value",
      label: "Credit value",
      value: `$${(balance.used * USD_PER_AI_CREDIT).toFixed(2)}`,
    });
  if (snapshot.overage_permitted !== undefined)
    details.push({
      id: "overage",
      label: "Overage",
      value: overageValue(snapshot.overage_permitted, snapshot.overage_count),
    });
  if (hasCappedWindow && snapshot.remaining !== undefined && snapshot.entitlement !== undefined) {
    // A cleared has_quota signals exhaustion. An active allowance can report real overage.
    const remaining =
      snapshot.has_quota === false ? Math.max(0, snapshot.remaining) : snapshot.remaining;
    details.push({
      id: "premium_remaining",
      label: "Premium requests remaining",
      value: `${remaining} / ${snapshot.entitlement}`,
    });
  }
  return details;
}

function quotaBalance(
  quota: (typeof QUOTAS)[number],
  snapshot: QuotaSnapshot,
  accountTokenBilling: boolean | undefined,
  resetsAt: string | null,
): UsageBalance | null {
  // Unlimited quotas report entitlement and remaining as 0; they are not a cap.
  const limit =
    snapshot.unlimited || snapshot.entitlement === 0 ? null : (snapshot.entitlement ?? null);
  const remaining =
    snapshot.unlimited || snapshot.entitlement === 0 ? null : (snapshot.remaining ?? null);
  const used =
    snapshot.credits_used ?? (limit !== null && remaining !== null ? limit - remaining : null);
  const hasCappedPercentage =
    snapshot.unlimited !== true &&
    snapshot.entitlement !== 0 &&
    snapshot.percent_remaining !== undefined;
  if (limit === null && !(used !== null && used > 0) && !hasCappedPercentage) return null;
  const tokenBilling = snapshot.token_based_billing ?? accountTokenBilling ?? false;
  return {
    id: quota.id,
    label: quota.label,
    used,
    remaining,
    limit,
    unit: tokenBilling ? "credits" : "requests",
    resetsAt,
    tone: limit === null ? "default" : balanceToneFromRemaining(remaining),
  };
}

function overageValue(permitted: boolean, count: number | undefined): string {
  if (!permitted) return "Not permitted";
  return count ? `Permitted · ${count} used` : "Permitted";
}
