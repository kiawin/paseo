import type { JsonValue } from "@getpaseo/protocol/agent-types";

import type { Logger } from "pino";
import { z } from "zod";
import { WorktreeLocationSchema } from "@getpaseo/protocol/messages";

import {
  existsWorkspaceRegistryOnDisk,
  loadWorkspaceRecords,
} from "./workspace-registry-storage.js";
import { applyRecordPatch } from "./record-patch.js";
import { ArchivableFileBackedRegistry } from "./file-backed-registry.js";
import { areEquivalentPaths } from "../utils/path.js";
import {
  generateProjectId,
  type PersistedProjectKind,
  type PersistedWorkspaceKind,
} from "./workspace-registry-model.js";
import type { UntrustedWorkspaceSource } from "./workspace-automation-gate.js";

const UntrustedWorkspaceSourceSchema = z.object({
  kind: z.literal("change_request"),
  forge: z.string(),
  number: z.number().int().positive(),
  headRepository: z.string(),
});

const PersistedProjectRecordSchema = z.object({
  projectId: z.string(),
  rootPath: z.string(),
  kind: z.enum(["git", "non_git"]),
  displayName: z.string(),
  // COMPAT(projectKey): added in v0.2.4 on 2026-07-28; remove optional after 2027-01-28.
  projectKey: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // User-set override layered over the derived displayName. Reconciliation
  // never touches this. Null means "use the derived name". Added for #987.
  customName: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // Where this project's Paseo-managed worktrees are cut. Machine-local on
  // purpose: paseo.json is committed, so a custom root there would be an
  // attacker-controlled delete target, and it is read from inside the worktree
  // after creation, which makes it circular for deciding placement.
  // COMPAT(projectWorktreeLocation): added in v0.8.0, remove optional after 2027-09-02.
  // Governs where the NEXT worktree is cut. Existing worktrees keep the
  // placement class persisted on their own workspace record.
  worktreeLocation: WorktreeLocationSchema.nullable()
    .optional()
    .transform((value) => value ?? null),
  // Identifies the project's stored custom icon; null means automatic.
  customIconRevision: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // User-set: leaves the project and its workspaces out of the sidebar's
  // project list. Machine-local, like customName. Nothing else reads it.
  // COMPAT(projectHidden): added in v0.15.x, remove optional after 2027-05-06.
  hidden: z
    .boolean()
    .optional()
    .transform((value) => value ?? false),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
});

const PersistedWorkspaceRecordSchema = z.object({
  parentWorkspaceId: z.string().optional(),
  workspaceId: z.string(),
  projectId: z.string().nullable(),
  cwd: z.string(),
  kind: z.enum(["local_checkout", "worktree", "directory"]),
  displayName: z.string(),
  // User-set title layered over the derived displayName. In Model B the title is
  // the workspace identity; branch/directory are backing metadata. Reconciliation
  // never touches this. Null means "use the derived displayName".
  title: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // The worktree's git branch. Decoupled from displayName/title by construction:
  // displayName holds the human name (title), branch holds the git branch. Only
  // worktree workspaces carry a branch; directory/local_checkout leave it null.
  branch: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  head: z.string().optional(),
  // Exact checkout/worktree root backing cwd. This differs from cwd when the
  // selected project is a subdirectory inside a repository. Persist it so
  // archive and recovery do not need the directory to still exist in order to
  // recover placement.
  worktreeRoot: z.string().nullable().default(null),
  // Comparison base preserved across worktree deletion and restore. New branch-off
  // workspaces store the resolved ref (e.g. refs/remotes/upstream/main); legacy and
  // PR checkout records may contain a bare branch name. Ordinary checkouts use null.
  baseBranch: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  isPaseoOwnedWorktree: z.boolean().default(false),
  isPaseoOwnedDirectory: z.boolean().default(false),
  // How this worktree's directory may be removed, fixed when Paseo created it.
  // COMPAT(projectWorktreeLocation): added in v0.8.0, remove optional after 2027-09-02.
  //
  // Never re-derive this from the project's current worktree location: mode is
  // mutable while placement is not, so a project switched to "managed" would
  // otherwise point the forced recursive delete at a shared-namespace path.
  //
  // Absence does NOT imply "managed". A daemon predating this field strips it on
  // any re-parse, so readers fall back to the worktree's path instead — see
  // resolveWorktreeDeletionPolicy.
  worktreePlacement: z.enum(["managed", "external"]).nullable().optional().default(null),
  mainRepoRoot: z.string().nullable().default(null),
  worktreeManagerPluginId: z.string().min(1).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  // COMPAT(autoArchivedChangeRequestUrl): added in v0.2.6, remove optional parsing after 2027-01-31.
  // Records the merged change request whose automatic archive was consumed.
  autoArchivedChangeRequestUrl: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  pinnedAt: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // Undefined means inherit the host-level Paseo tools setting. False opts this
  // workspace out; true is not persisted because workspaces cannot re-enable a
  // host-level kill switch.
  agentToolsEnabled: z.boolean().optional(),
  labels: z.array(z.string()).optional(),
  // Plugin-owned data. Paseo stores it and never reads a key.
  metadata: z.record(z.string(), z.custom<JsonValue>()).default({}),
  untrustedSource: UntrustedWorkspaceSourceSchema.optional(),
  // Public discovery visibility. Contents retain their ordinary lifecycle.
  background: z.boolean().optional().default(false),
});

export type PersistedProjectRecord = z.infer<typeof PersistedProjectRecordSchema>;
export type PersistedWorkspaceRecord = z.infer<typeof PersistedWorkspaceRecordSchema>;

export interface WorkspaceMutation {
  kind: "upsert" | "archive" | "remove";
  workspaceId: string;
  workspace: PersistedWorkspaceRecord | null;
  expectsInitialAgent?: boolean;
}

export interface WorkspaceMutationContext {
  expectsInitialAgent?: boolean;
  publish?: boolean;
  deferToken?: symbol;
}

export interface WorkspaceArchiveContext {
  autoArchivedChangeRequestUrl?: string;
  head?: string;
}

export interface ProjectMutation {
  kind: "upsert" | "archive" | "remove";
  projectId: string;
  project: PersistedProjectRecord | null;
}

export interface ProjectRegistry {
  initialize(): Promise<void>;
  existsOnDisk(): Promise<boolean>;
  list(): Promise<PersistedProjectRecord[]>;
  get(projectId: string): Promise<PersistedProjectRecord | null>;
  getOrCreateActiveByRoot(input: {
    rootPath: string;
    kind: PersistedProjectKind;
    displayName: string;
    projectKey?: string;
    timestamp: string;
  }): Promise<PersistedProjectRecord>;
  upsert(record: PersistedProjectRecord): Promise<void>;
  update(
    projectId: string,
    updater: (record: PersistedProjectRecord) => PersistedProjectRecord,
  ): Promise<PersistedProjectRecord | null>;
  archive(projectId: string, archivedAt: string): Promise<void>;
  remove(projectId: string): Promise<void>;
  /** Central lifecycle seam for daemon-global project observers. */
  subscribeToMutations?(listener: (mutation: ProjectMutation) => void | Promise<void>): () => void;
}

export interface WorkspaceRegistry {
  initialize(): Promise<void>;
  existsOnDisk(): Promise<boolean>;
  listAll(): Promise<PersistedWorkspaceRecord[]>;
  listActive(): Promise<PersistedWorkspaceRecord[]>;
  get(workspaceId: string): Promise<PersistedWorkspaceRecord | null>;
  peekSync?(workspaceId: string): PersistedWorkspaceRecord | null | undefined;
  update(
    workspaceId: string,
    updater: (record: PersistedWorkspaceRecord) => PersistedWorkspaceRecord,
  ): Promise<PersistedWorkspaceRecord | null>;
  upsert(record: PersistedWorkspaceRecord, context?: WorkspaceMutationContext): Promise<void>;
  /**
   * Hold `workspace_update` broadcasts for an already-active workspace until `publishUpsert`
   * releases `token`, without hiding the workspace from `WorkspaceDirectory` reads.
   */
  deferBroadcast?(workspaceId: string, token: symbol): void;
  /** Broadcast a previously persisted workspace upsert after dependent state finishes restoring. */
  publishUpsert?(
    record: PersistedWorkspaceRecord,
    context?: Omit<WorkspaceMutationContext, "publish">,
  ): Promise<void>;
  /** True while an unarchive persisted the workspace record with `publish: false` and has not published yet. */
  isPublicationDeferred?(workspaceId: string): boolean;
  /** True while `workspace_update` broadcasts are held (either deferred publication or deferred broadcast). */
  isBroadcastDeferred?(workspaceId: string): boolean;
  /**
   * Resolves once any in-flight deferred or settling publication for `workspaceId` completes.
   * Returns true if this call waited on an active publication barrier.
   */
  waitForDeferredPublication?(workspaceId: string): Promise<boolean>;
  archive(
    workspaceId: string,
    archivedAt: string,
    context?: WorkspaceArchiveContext,
  ): Promise<boolean>;
  remove(workspaceId: string): Promise<void>;
  /** Central lifecycle seam for daemon-global workspace observers. */
  subscribeToMutations?(
    listener: (mutation: WorkspaceMutation) => void | Promise<void>,
  ): () => void;
  /** Runs while a deferred workspace unarchive is still hidden so sessions can flush dependent agent updates first. */
  subscribeBeforePublish?(listener: (workspaceId: string) => void | Promise<void>): () => void;
}

export class FileBackedProjectRegistry
  extends ArchivableFileBackedRegistry<PersistedProjectRecord>
  implements ProjectRegistry
{
  private allocationQueue: Promise<void> = Promise.resolve();
  private readonly projectIdFactory: () => string;
  private readonly mutationListeners = new Set<
    (mutation: {
      kind: "upsert" | "archive" | "remove";
      projectId: string;
      project: PersistedProjectRecord | null;
    }) => void | Promise<void>
  >();
  private readonly pendingRemovalListeners = new Set<(projectId: string) => void | Promise<void>>();

  constructor(
    filePath: string,
    logger: Logger,
    options?: {
      projectIdFactory?: () => string;
      writeRecords?: (
        filePath: string,
        records: readonly PersistedProjectRecord[],
      ) => Promise<void>;
    },
  ) {
    super({
      filePath,
      logger,
      schema: PersistedProjectRecordSchema,
      getId: (record) => record.projectId,
      component: "projects",
      module: "workspace-registry",
      writeRecords: options?.writeRecords,
    });
    this.projectIdFactory = options?.projectIdFactory ?? generateProjectId;
  }

  async getOrCreateActiveByRoot(input: {
    rootPath: string;
    kind: PersistedProjectKind;
    displayName: string;
    projectKey?: string;
    timestamp: string;
  }): Promise<PersistedProjectRecord> {
    const previous = this.allocationQueue;
    let release!: () => void;
    this.allocationQueue = new Promise<void>((resolve) => (release = resolve));
    await previous;
    try {
      const active = (await this.list())
        .filter(
          (project) => !project.archivedAt && areEquivalentPaths(project.rootPath, input.rootPath),
        )
        .sort(
          (left, right) =>
            Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
            left.projectId.localeCompare(right.projectId),
        )[0];
      if (active) {
        if (active.kind === input.kind && active.projectKey === (input.projectKey ?? null))
          return active;
        const refreshed = {
          ...active,
          kind: input.kind,
          projectKey: input.projectKey ?? null,
          updatedAt: input.timestamp,
        };
        await this.upsert(refreshed);
        return refreshed;
      }

      for (;;) {
        const projectId = this.projectIdFactory();
        if (await this.get(projectId)) continue;
        const record = createPersistedProjectRecord({
          projectId,
          rootPath: input.rootPath,
          kind: input.kind,
          displayName: input.displayName,
          projectKey: input.projectKey ?? null,
          createdAt: input.timestamp,
          updatedAt: input.timestamp,
        });
        await this.upsert(record);
        return record;
      }
    } finally {
      release();
    }
  }

  subscribeToMutations(
    listener: (mutation: {
      kind: "upsert" | "archive" | "remove";
      projectId: string;
      project: PersistedProjectRecord | null;
    }) => void | Promise<void>,
  ): () => void {
    this.mutationListeners.add(listener);
    return () => this.mutationListeners.delete(listener);
  }

  override async upsert(record: PersistedProjectRecord): Promise<void> {
    await super.upsert(record);
    await this.notifyMutation({ kind: "upsert", projectId: record.projectId, project: record });
  }

  override async update(
    projectId: string,
    updater: (record: PersistedProjectRecord) => PersistedProjectRecord,
  ): Promise<PersistedProjectRecord | null> {
    const project = await super.update(projectId, updater);
    if (!project) return null;
    await this.notifyMutation({ kind: "upsert", projectId, project });
    return project;
  }

  async archive(projectId: string, archivedAt: string): Promise<void> {
    const project = await this.archiveIfActive(projectId, archivedAt);
    if (!project) return;
    await this.notifyMutation({ kind: "archive", projectId, project });
  }

  /**
   * Runs before a project record is removed, and may refuse the removal by throwing.
   *
   * `subscribeToMutations` fires after the commit and swallows listener failures, which is right
   * for publication but wrong for a cascade: a crash partway through leaves the project already
   * gone, so nothing retries and whatever it owned is orphaned for good. Cascading from here
   * makes the project record its own tombstone — the removal only completes once the cascade
   * has, and until then the user's next delete runs it again.
   */
  subscribeToPendingRemoval(listener: (projectId: string) => void | Promise<void>): () => void {
    this.pendingRemovalListeners.add(listener);
    return () => this.pendingRemovalListeners.delete(listener);
  }

  override async remove(projectId: string): Promise<void> {
    if (!(await this.get(projectId))) return;
    for (const listener of this.pendingRemovalListeners) {
      await listener(projectId);
    }
    const project = await this.removeIfPresent(projectId);
    if (!project) return;
    await this.notifyMutation({ kind: "remove", projectId, project: null });
  }

  private async notifyMutation(mutation: {
    kind: "upsert" | "archive" | "remove";
    projectId: string;
    project: PersistedProjectRecord | null;
  }): Promise<void> {
    await Promise.all(
      [...this.mutationListeners].map(async (listener) => {
        try {
          await listener(mutation);
        } catch (error) {
          // Matches the workspace registry: publication runs after the registry commit, so a
          // failing listener must not report failure for a removal that already happened.
          // Cascades reached from here have to be idempotent and retryable.
          this.logger.error({ err: error, mutation }, "Project mutation listener failed");
        }
      }),
    );
  }
}

export class FileBackedWorkspaceRegistry
  extends ArchivableFileBackedRegistry<PersistedWorkspaceRecord>
  implements WorkspaceRegistry
{
  private readonly mutationListeners = new Set<
    (mutation: WorkspaceMutation) => void | Promise<void>
  >();
  private readonly beforePublishListeners = new Set<
    (workspaceId: string) => void | Promise<void>
  >();
  private readonly deferredPublications = new Map<string, Set<symbol>>();
  private readonly deferredBroadcasts = new Map<string, Set<symbol>>();
  private readonly settlingPublicationCounts = new Map<string, number>();
  private readonly deferredWaiters = new Map<string, Set<() => void>>();

  private readonly legacyFilePath: string | null;

  /**
   * `filePath` is `workspaces.v2.json`. `legacyFilePath` is the `workspaces.json` it replaces,
   * read once on the first start after an upgrade. See `workspace-registry-storage.ts`.
   */
  constructor(
    filePath: string,
    logger: Logger,
    options?: {
      legacyFilePath?: string;
      writeRecords?: (
        filePath: string,
        records: readonly PersistedWorkspaceRecord[],
      ) => Promise<void>;
    },
  ) {
    super({
      filePath,
      logger,
      schema: PersistedWorkspaceRecordSchema,
      getId: (record) => record.workspaceId,
      component: "workspaces",
      module: "workspace-registry",
      writeRecords: options?.writeRecords,
    });
    this.legacyFilePath = options?.legacyFilePath ?? null;
  }

  override existsOnDisk(): Promise<boolean> {
    return existsWorkspaceRegistryOnDisk({
      filePath: this.filePath,
      legacyFilePath: this.legacyFilePath,
    });
  }

  protected override readStoredRecords(): Promise<PersistedWorkspaceRecord[]> {
    return loadWorkspaceRecords({
      filePath: this.filePath,
      legacyFilePath: this.legacyFilePath,
      schema: PersistedWorkspaceRecordSchema,
      writeRecords: this.writeRecords,
      logger: this.logger,
    });
  }

  subscribeToMutations(
    listener: (mutation: WorkspaceMutation) => void | Promise<void>,
  ): () => void {
    this.mutationListeners.add(listener);
    return () => this.mutationListeners.delete(listener);
  }

  subscribeBeforePublish(listener: (workspaceId: string) => void | Promise<void>): () => void {
    this.beforePublishListeners.add(listener);
    return () => this.beforePublishListeners.delete(listener);
  }

  deferBroadcast(workspaceId: string, token: symbol): void {
    let tokens = this.deferredBroadcasts.get(workspaceId);
    if (!tokens) {
      tokens = new Set();
      this.deferredBroadcasts.set(workspaceId, tokens);
    }
    tokens.add(token);
  }

  private acquireDeferredPublication(workspaceId: string, token: symbol): void {
    let tokens = this.deferredPublications.get(workspaceId);
    if (!tokens) {
      tokens = new Set();
      this.deferredPublications.set(workspaceId, tokens);
    }
    tokens.add(token);
  }

  private hasDeferredToken(workspaceId: string, token?: symbol): boolean {
    const pubTokens = this.deferredPublications.get(workspaceId);
    if (pubTokens && pubTokens.size > 0 && (!token || pubTokens.has(token))) return true;
    const broadcastTokens = this.deferredBroadcasts.get(workspaceId);
    if (broadcastTokens && broadcastTokens.size > 0 && (!token || broadcastTokens.has(token))) {
      return true;
    }
    return false;
  }

  private clearAllDeferredHolds(workspaceId: string): void {
    this.deferredPublications.delete(workspaceId);
    this.deferredBroadcasts.delete(workspaceId);
  }

  private resolveDeferredWaitersIfSettled(workspaceId: string): void {
    if (
      this.isBroadcastDeferred(workspaceId) ||
      (this.settlingPublicationCounts.get(workspaceId) ?? 0) > 0
    ) {
      return;
    }
    const waiters = this.deferredWaiters.get(workspaceId);
    if (!waiters) return;
    this.deferredWaiters.delete(workspaceId);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private releaseDeferredPublication(
    workspaceId: string,
    token?: symbol,
    options?: { resolveWaiters?: boolean },
  ): void {
    const releaseFrom = (store: Map<string, Set<symbol>>): boolean => {
      const tokens = store.get(workspaceId);
      if (!tokens) return false;
      if (token) {
        if (!tokens.delete(token)) return false;
      } else {
        const first = tokens.values().next().value;
        if (!first) return false;
        tokens.delete(first);
      }
      if (tokens.size === 0) {
        store.delete(workspaceId);
      }
      return true;
    };
    if (!releaseFrom(this.deferredPublications)) {
      releaseFrom(this.deferredBroadcasts);
    }
    if (options?.resolveWaiters !== false) {
      this.resolveDeferredWaitersIfSettled(workspaceId);
    }
  }

  override async update(
    workspaceId: string,
    updater: (record: PersistedWorkspaceRecord) => PersistedWorkspaceRecord,
  ): Promise<PersistedWorkspaceRecord | null> {
    const workspace = await super.update(workspaceId, updater);
    if (!workspace) return null;
    if (workspace.archivedAt) {
      this.clearAllDeferredHolds(workspaceId);
    }
    if (!this.isBroadcastDeferred(workspaceId)) {
      await this.notifyMutation({ kind: "upsert", workspaceId, workspace });
      this.resolveDeferredWaitersIfSettled(workspaceId);
    }
    return workspace;
  }

  override async upsert(
    record: PersistedWorkspaceRecord,
    context?: WorkspaceMutationContext,
  ): Promise<void> {
    if (context?.publish === false) {
      const token = context.deferToken ?? Symbol("workspace-defer");
      this.acquireDeferredPublication(record.workspaceId, token);
      try {
        await super.upsert(record);
      } catch (error) {
        this.releaseDeferredPublication(record.workspaceId, token);
        throw error;
      }
      return;
    }
    await super.upsert(record);
    if (record.archivedAt) {
      this.clearAllDeferredHolds(record.workspaceId);
    }
    if (this.isBroadcastDeferred(record.workspaceId)) {
      return;
    }
    try {
      await this.notifyMutation({
        kind: "upsert",
        workspaceId: record.workspaceId,
        workspace: record,
        ...(context?.expectsInitialAgent ? { expectsInitialAgent: true } : {}),
      });
    } finally {
      this.resolveDeferredWaitersIfSettled(record.workspaceId);
    }
  }

  async publishUpsert(
    record: PersistedWorkspaceRecord,
    context?: Omit<WorkspaceMutationContext, "publish">,
  ): Promise<void> {
    const token = context?.deferToken;
    if (!this.hasDeferredToken(record.workspaceId, token)) {
      return;
    }
    const workspaceId = record.workspaceId;
    this.settlingPublicationCounts.set(
      workspaceId,
      (this.settlingPublicationCounts.get(workspaceId) ?? 0) + 1,
    );
    // Keep the workspace deferred until every session finishes flushing dependent agent
    // updates, so no per-agent workspace update can race ahead of remaining agents.
    try {
      let stillOwnedAfterHook = false;
      try {
        await this.notifyBeforePublish(workspaceId);
        stillOwnedAfterHook = this.hasDeferredToken(workspaceId, token);
      } finally {
        if (this.hasDeferredToken(workspaceId, token)) {
          this.releaseDeferredPublication(workspaceId, token, { resolveWaiters: false });
        }
      }
      if (!stillOwnedAfterHook || this.isBroadcastDeferred(workspaceId)) {
        return;
      }
      const current = await this.get(workspaceId);
      if (!current || current.archivedAt) {
        return;
      }
      await this.notifyMutation({
        kind: "upsert",
        workspaceId: current.workspaceId,
        workspace: current,
        ...(context?.expectsInitialAgent ? { expectsInitialAgent: true } : {}),
      });
    } finally {
      const remaining = (this.settlingPublicationCounts.get(workspaceId) ?? 1) - 1;
      if (remaining <= 0) {
        this.settlingPublicationCounts.delete(workspaceId);
      } else {
        this.settlingPublicationCounts.set(workspaceId, remaining);
      }
      this.resolveDeferredWaitersIfSettled(workspaceId);
    }
  }

  isPublicationDeferred(workspaceId: string): boolean {
    return (this.deferredPublications.get(workspaceId)?.size ?? 0) > 0;
  }

  isBroadcastDeferred(workspaceId: string): boolean {
    return (
      this.isPublicationDeferred(workspaceId) ||
      (this.deferredBroadcasts.get(workspaceId)?.size ?? 0) > 0
    );
  }

  async waitForDeferredPublication(workspaceId: string): Promise<boolean> {
    let waited = false;
    while (
      this.isBroadcastDeferred(workspaceId) ||
      (this.settlingPublicationCounts.get(workspaceId) ?? 0) > 0
    ) {
      waited = true;
      await new Promise<void>((resolve) => {
        let waiters = this.deferredWaiters.get(workspaceId);
        if (!waiters) {
          waiters = new Set();
          this.deferredWaiters.set(workspaceId, waiters);
        }
        waiters.add(resolve);
      });
    }
    return waited;
  }

  async archive(
    workspaceId: string,
    archivedAt: string,
    context?: WorkspaceArchiveContext,
  ): Promise<boolean> {
    const [workspace] = await this.mutateMany((records) => {
      const existing = records.get(workspaceId);
      if (!existing || existing.archivedAt) return [];
      return [
        {
          ...existing,
          updatedAt: archivedAt,
          archivedAt,
          head: context?.head,
          ...(context?.autoArchivedChangeRequestUrl
            ? { autoArchivedChangeRequestUrl: context.autoArchivedChangeRequestUrl }
            : {}),
        },
      ];
    });
    if (!workspace) return false;
    this.clearAllDeferredHolds(workspaceId);
    try {
      await this.notifyMutation({ kind: "archive", workspaceId, workspace });
    } finally {
      this.resolveDeferredWaitersIfSettled(workspaceId);
    }
    return true;
  }

  override async remove(workspaceId: string): Promise<void> {
    const workspace = await this.removeIfPresent(workspaceId);
    if (!workspace) return;
    this.clearAllDeferredHolds(workspaceId);
    try {
      await this.notifyMutation({ kind: "remove", workspaceId, workspace });
    } finally {
      this.resolveDeferredWaitersIfSettled(workspaceId);
    }
  }

  async commitWorkspaceLabelMutation<TResult>(input: {
    stage: (records: ReadonlyMap<string, PersistedWorkspaceRecord>) => {
      updates: readonly PersistedWorkspaceRecord[];
      result: TResult;
      forcePersist: boolean;
    };
    beforeWorkspaceWrite: (records: readonly PersistedWorkspaceRecord[]) => Promise<void>;
    afterWorkspaceWrite: () => Promise<void>;
    afterCommit: () => void;
    publish?: boolean;
  }): Promise<TResult> {
    let changed: PersistedWorkspaceRecord[] = [];
    const committed = await this.mutateCache(
      (records) => {
        const staged = input.stage(records);
        changed = staged.updates.map((record) => PersistedWorkspaceRecordSchema.parse(record));
        for (const record of changed) records.set(record.workspaceId, record);
        return { result: staged.result, forcePersist: staged.forcePersist };
      },
      {
        forcePersist: (output) => output.forcePersist,
        beforeWrite: input.beforeWorkspaceWrite,
        afterWrite: input.afterWorkspaceWrite,
        afterCommit: input.afterCommit,
      },
    );
    if (input.publish !== false) {
      await Promise.all(
        changed
          .filter((workspace) => !this.isBroadcastDeferred(workspace.workspaceId))
          .map((workspace) =>
            this.notifyMutation({ kind: "upsert", workspaceId: workspace.workspaceId, workspace }),
          ),
      );
    }
    return committed.result;
  }

  blockAllMutationsUntilRestart(): void {
    this.freezeMutationsUntilRestart();
  }

  private async notifyBeforePublish(workspaceId: string): Promise<void> {
    await Promise.all(
      [...this.beforePublishListeners].map(async (listener) => {
        try {
          await listener(workspaceId);
        } catch (error) {
          this.logger.error(
            { err: error, workspaceId },
            "Workspace before-publish listener failed",
          );
        }
      }),
    );
  }

  private async notifyMutation(mutation: WorkspaceMutation): Promise<void> {
    await Promise.all(
      [...this.mutationListeners].map(async (listener) => {
        try {
          await listener(mutation);
        } catch (error) {
          // Publication happens after the registry commit and cannot make durable state fail.
          this.logger.error({ err: error, mutation }, "Workspace mutation listener failed");
        }
      }),
    );
  }
}

export function createPersistedProjectRecord(input: {
  projectId: string;
  rootPath: string;
  kind: PersistedProjectKind;
  displayName: string;
  customName?: string | null;
  projectKey?: string | null;
  customIconRevision?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
}): PersistedProjectRecord {
  return PersistedProjectRecordSchema.parse({
    ...input,
    customName: input.customName ?? null,
    projectKey: input.projectKey ?? null,
    customIconRevision: input.customIconRevision ?? null,
    archivedAt: input.archivedAt ?? null,
  });
}

export function resolveProjectDisplayName(record: PersistedProjectRecord): string {
  return record.customName ?? record.displayName;
}

export function createPersistedWorkspaceRecord(input: {
  parentWorkspaceId?: string;
  workspaceId: string;
  projectId: string | null;
  cwd: string;
  kind: PersistedWorkspaceKind;
  displayName: string;
  title?: string | null;
  branch?: string | null;
  worktreeRoot?: string | null;
  baseBranch?: string | null;
  isPaseoOwnedWorktree?: boolean;
  isPaseoOwnedDirectory?: boolean;
  worktreePlacement?: "managed" | "external" | null;
  mainRepoRoot?: string | null;
  worktreeManagerPluginId?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  autoArchivedChangeRequestUrl?: string | null;
  pinnedAt?: string | null;
  agentToolsEnabled?: boolean;
  labels?: string[];
  metadata?: Record<string, JsonValue>;
  untrustedSource?: UntrustedWorkspaceSource;
  background?: boolean;
}): PersistedWorkspaceRecord {
  const { background, worktreeManagerPluginId, ...rest } = input;
  return PersistedWorkspaceRecordSchema.parse({
    ...rest,
    background: background ?? false,
    title: input.title ?? null,
    branch: input.branch ?? null,
    worktreeRoot: input.worktreeRoot ?? null,
    baseBranch: input.baseBranch ?? null,
    isPaseoOwnedWorktree: input.isPaseoOwnedWorktree ?? false,
    isPaseoOwnedDirectory: input.isPaseoOwnedDirectory ?? false,
    worktreePlacement: input.worktreePlacement ?? null,
    mainRepoRoot: input.mainRepoRoot ?? null,
    ...(worktreeManagerPluginId ? { worktreeManagerPluginId } : {}),
    archivedAt: input.archivedAt ?? null,
    autoArchivedChangeRequestUrl: input.autoArchivedChangeRequestUrl ?? null,
    pinnedAt: input.pinnedAt ?? null,
    ...(input.metadata !== undefined
      ? { metadata: applyRecordPatch<JsonValue>({}, input.metadata) }
      : {}),
    ...(input.agentToolsEnabled !== undefined
      ? { agentToolsEnabled: input.agentToolsEnabled }
      : {}),
  });
}

// The single workspace-name rule: the title always wins; otherwise fall back to
// the freshest available derived display name (a live branch snapshot when the
// caller has one, the persisted displayName otherwise).
export function resolveWorkspaceName(input: {
  title: string | null;
  derivedDisplayName: string;
}): string {
  return input.title ?? input.derivedDisplayName;
}

export function resolveWorkspaceDisplayName(record: PersistedWorkspaceRecord): string {
  return resolveWorkspaceName({ title: record.title, derivedDisplayName: record.displayName });
}
