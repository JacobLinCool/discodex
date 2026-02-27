import type {
    ApprovalMode,
    ModelReasoningEffort,
    SandboxMode,
    WebSearchMode,
} from "@openai/codex-sdk";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "../../generated/prisma/client.js";
import {
    DEFAULT_USER_POLICY,
    getPolicyValue,
    type CapabilityKey,
    type UserPolicy,
} from "../access-policy.js";
import {
    isManagerActionStatus,
    isProjectStatus,
    isProjectThreadStatus,
    isRunJobStatus,
    parseThreadSettingState,
    toAccessAuditLog,
    toDbTimestamp,
    toGuildInstallation,
    toManagerActionRecord,
    toProject,
    toProjectThread,
    toRunJob,
    toSqliteDatasourceUrl,
    toThreadSettings,
    toUserGroupPolicy,
} from "./state-mappers.js";
import type {
    AddRunJobInput,
    CreateManagerActionInput,
    CreateProjectInput,
    EnsureProjectThreadInput,
    GuildInstallation,
    ManagerActionRecord,
    ManagerActionStatus,
    Project,
    ProjectStatus,
    ProjectThread,
    ProjectThreadStatus,
    RunJob,
    RunJobStatus,
    SetGuildRoleMappingInput,
    SetThreadSettingsInput,
    ThreadSettings,
    UpsertUserGroupPolicyInput,
    UserGroupPolicy,
} from "./state-types.js";
export * from "./state-types.js";

// Prisma-backed persistence for guild install, project/thread state, and queue jobs.
export class BotStateStore {
    private readonly prisma: PrismaClient;
    private readonly ready: Promise<void>;

    constructor(dbPath: string) {
        const dbDir = path.dirname(dbPath);
        if (dbDir && dbDir !== ".") {
            mkdirSync(dbDir, { recursive: true });
        }

        const adapter = new PrismaBetterSqlite3({
            url: toSqliteDatasourceUrl(dbPath),
        });

        this.prisma = new PrismaClient({
            adapter,
        });

        this.ready = this.prisma
            .$connect()
            .then(async () => this.assertSchemaReady());
    }

    private async ensureReady() {
        await this.ready;
    }

    private async assertSchemaReady() {
        try {
            await this.prisma.$executeRawUnsafe(`PRAGMA journal_mode = WAL;`);
            await this.prisma.$executeRawUnsafe(`PRAGMA foreign_keys = ON;`);
            await this.prisma.$queryRawUnsafe(
                `SELECT guild_id, admin_role_id, user_role_id FROM guild_installations LIMIT 1;`,
            );
            await this.prisma.$queryRawUnsafe(
                `SELECT guild_id, allow_manager_debug_toggle, allow_auth_manage_self FROM user_group_policies LIMIT 1;`,
            );
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error);
            throw new Error(
                [
                    "Database schema is not initialized for this app version.",
                    "Run `pnpm run prisma:migrate:deploy` before starting the bot.",
                    `Underlying error: ${reason}`,
                ].join(" "),
            );
        }
    }

    async close() {
        await this.prisma.$disconnect();
    }

    async getGuildInstallation(
        guildId: string,
    ): Promise<GuildInstallation | undefined> {
        await this.ensureReady();
        const row = await this.prisma.guildInstallation.findUnique({
            where: { guildId },
        });

        if (!row) return undefined;
        return toGuildInstallation(row);
    }

    async upsertGuildInstallation(input: {
        guildId: string;
        categoryId: string;
        managerChannelId: string;
        adminRoleId: string;
        userRoleId: string;
    }): Promise<GuildInstallation> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const row = await this.prisma.guildInstallation.upsert({
            where: { guildId: input.guildId },
            create: {
                guildId: input.guildId,
                categoryId: input.categoryId,
                managerChannelId: input.managerChannelId,
                managerCodexThreadId: null,
                managerDebugEnabled: false,
                adminRoleId: input.adminRoleId,
                userRoleId: input.userRoleId,
                createdAt: now,
                updatedAt: now,
            },
            update: {
                categoryId: input.categoryId,
                managerChannelId: input.managerChannelId,
                adminRoleId: input.adminRoleId,
                userRoleId: input.userRoleId,
                updatedAt: now,
            },
        });

        return toGuildInstallation(row);
    }

    async setGuildRoleMapping(input: SetGuildRoleMappingInput) {
        await this.ensureReady();
        const installation = await this.prisma.guildInstallation.findUnique({
            where: { guildId: input.guildId },
        });
        if (!installation) {
            throw new Error(`guild installation not found: ${input.guildId}`);
        }

        const row = await this.prisma.guildInstallation.update({
            where: { guildId: input.guildId },
            data: {
                adminRoleId: input.adminRoleId ?? installation.adminRoleId,
                userRoleId: input.userRoleId ?? installation.userRoleId,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });

        return toGuildInstallation(row);
    }

    async setGuildManagerCodexThreadId(guildId: string, codexThreadId: string) {
        await this.ensureReady();
        await this.prisma.guildInstallation.updateMany({
            where: { guildId },
            data: {
                managerCodexThreadId: codexThreadId,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async setGuildManagerDebugEnabled(guildId: string, enabled: boolean) {
        await this.ensureReady();
        await this.prisma.guildInstallation.updateMany({
            where: { guildId },
            data: {
                managerDebugEnabled: enabled,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async getUserGroupPolicy(
        guildId: string,
    ): Promise<UserGroupPolicy | undefined> {
        await this.ensureReady();
        const row = await this.prisma.userGroupPolicy.findUnique({
            where: { guildId },
        });
        if (!row) return undefined;
        return toUserGroupPolicy(row);
    }

    async upsertUserGroupPolicy(
        input: UpsertUserGroupPolicyInput,
    ): Promise<UserGroupPolicy> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());
        const existing = await this.prisma.userGroupPolicy.findUnique({
            where: { guildId: input.guildId },
        });

        const resolved: UserPolicy = {
            allowThreadChat:
                input.allowThreadChat ??
                existing?.allowThreadChat ??
                DEFAULT_USER_POLICY.allowThreadChat,
            allowThreadSettingsView:
                input.allowThreadSettingsView ??
                existing?.allowThreadSettingsView ??
                DEFAULT_USER_POLICY.allowThreadSettingsView,
            allowThreadSettingsSet:
                input.allowThreadSettingsSet ??
                existing?.allowThreadSettingsSet ??
                DEFAULT_USER_POLICY.allowThreadSettingsSet,
            allowThreadPauseResume:
                input.allowThreadPauseResume ??
                existing?.allowThreadPauseResume ??
                DEFAULT_USER_POLICY.allowThreadPauseResume,
            allowThreadResetContext:
                input.allowThreadResetContext ??
                existing?.allowThreadResetContext ??
                DEFAULT_USER_POLICY.allowThreadResetContext,
            allowManagerUse:
                input.allowManagerUse ??
                existing?.allowManagerUse ??
                DEFAULT_USER_POLICY.allowManagerUse,
            allowManagerMutate:
                input.allowManagerMutate ??
                existing?.allowManagerMutate ??
                DEFAULT_USER_POLICY.allowManagerMutate,
            allowManagerDebugToggle:
                input.allowManagerDebugToggle ??
                existing?.allowManagerDebugToggle ??
                DEFAULT_USER_POLICY.allowManagerDebugToggle,
            allowAuthManageSelf:
                input.allowAuthManageSelf ??
                existing?.allowAuthManageSelf ??
                DEFAULT_USER_POLICY.allowAuthManageSelf,
        };

        const row = await this.prisma.userGroupPolicy.upsert({
            where: {
                guildId: input.guildId,
            },
            create: {
                guildId: input.guildId,
                ...resolved,
                updatedBy: input.updatedBy,
                updatedAt: now,
            },
            update: {
                ...resolved,
                updatedBy: input.updatedBy,
                updatedAt: now,
            },
        });

        return toUserGroupPolicy(row);
    }

    async resetUserGroupPolicy(guildId: string, updatedBy: string) {
        return this.upsertUserGroupPolicy({
            guildId,
            updatedBy,
            ...DEFAULT_USER_POLICY,
        });
    }

    async setUserPolicyCapability(
        guildId: string,
        capability: CapabilityKey,
        enabled: boolean,
        updatedBy: string,
    ) {
        const existing = await this.getUserGroupPolicy(guildId);
        const base = existing ?? {
            guildId,
            ...DEFAULT_USER_POLICY,
            updatedBy,
            updatedAt: Date.now(),
        };

        return this.upsertUserGroupPolicy({
            guildId,
            updatedBy,
            allowThreadChat:
                capability === "thread_chat" ? enabled : base.allowThreadChat,
            allowThreadSettingsView:
                capability === "thread_settings_view"
                    ? enabled
                    : base.allowThreadSettingsView,
            allowThreadSettingsSet:
                capability === "thread_settings_set"
                    ? enabled
                    : base.allowThreadSettingsSet,
            allowThreadPauseResume:
                capability === "thread_pause_resume"
                    ? enabled
                    : base.allowThreadPauseResume,
            allowThreadResetContext:
                capability === "thread_reset_context"
                    ? enabled
                    : base.allowThreadResetContext,
            allowManagerUse:
                capability === "manager_use" ? enabled : base.allowManagerUse,
            allowManagerMutate:
                capability === "manager_mutate"
                    ? enabled
                    : base.allowManagerMutate,
            allowManagerDebugToggle:
                capability === "manager_debug_toggle"
                    ? enabled
                    : base.allowManagerDebugToggle,
            allowAuthManageSelf:
                capability === "auth_manage_self"
                    ? enabled
                    : base.allowAuthManageSelf,
        });
    }

    async getUserPolicyCapability(
        guildId: string,
        capability: CapabilityKey,
    ): Promise<boolean> {
        const policy = await this.getUserGroupPolicy(guildId);
        const target = policy ?? {
            guildId,
            ...DEFAULT_USER_POLICY,
            updatedBy: "system",
            updatedAt: Date.now(),
        };
        return getPolicyValue(target, capability);
    }

    async appendAccessAuditLog(input: {
        guildId: string;
        actorId: string;
        capability: CapabilityKey;
        allowed: boolean;
        source: string;
        context: string;
    }) {
        await this.ensureReady();
        const row = await this.prisma.accessAuditLog.create({
            data: {
                guildId: input.guildId,
                actorId: input.actorId,
                capability: input.capability,
                allowed: input.allowed,
                source: input.source,
                context: input.context,
                createdAt: toDbTimestamp(Date.now()),
            },
        });
        return toAccessAuditLog(row);
    }

    async createProject(input: CreateProjectInput): Promise<Project> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const row = await this.prisma.project.create({
            data: {
                guildId: input.guildId,
                channelId: input.channelId,
                name: input.name,
                slug: input.slug,
                workspacePath: input.workspacePath,
                status: "active",
                defaultModel: input.defaultModel ?? null,
                defaultReasoningEffort: input.defaultReasoningEffort ?? null,
                defaultApprovalPolicy: input.defaultApprovalPolicy ?? null,
                defaultSandboxMode: input.defaultSandboxMode ?? null,
                defaultWebSearchMode: input.defaultWebSearchMode ?? null,
                defaultNetworkAccessEnabled:
                    input.defaultNetworkAccessEnabled ?? false,
                createdBy: input.createdBy,
                createdAt: now,
                updatedAt: now,
                archivedAt: null,
            },
        });

        return toProject(row);
    }

    async getProjectByChannelId(
        channelId: string,
    ): Promise<Project | undefined> {
        await this.ensureReady();
        const row = await this.prisma.project.findUnique({
            where: { channelId },
        });
        if (!row || !isProjectStatus(row.status)) return undefined;
        return toProject(row);
    }

    async getProjectById(projectId: number): Promise<Project | undefined> {
        await this.ensureReady();
        const row = await this.prisma.project.findUnique({
            where: { id: projectId },
        });
        if (!row || !isProjectStatus(row.status)) return undefined;
        return toProject(row);
    }

    async findProjectByGuildAndName(
        guildId: string,
        projectName: string,
    ): Promise<Project | undefined> {
        await this.ensureReady();
        const rows = await this.prisma.project.findMany({
            where: { guildId },
            orderBy: {
                createdAt: "asc",
            },
        });

        const row = rows.find(
            (entry) => entry.name.toLowerCase() === projectName.toLowerCase(),
        );
        if (!row || !isProjectStatus(row.status)) return undefined;
        return toProject(row);
    }

    async listProjectsByGuild(
        guildId: string,
        options?: { includeArchived?: boolean },
    ): Promise<Project[]> {
        await this.ensureReady();
        const includeArchived = options?.includeArchived ?? true;

        const rows = await this.prisma.project.findMany({
            where: includeArchived
                ? { guildId }
                : {
                      guildId,
                      status: "active",
                  },
            orderBy: {
                createdAt: "asc",
            },
        });

        return rows
            .filter((row) => isProjectStatus(row.status))
            .map((row) => toProject(row));
    }

    async renameProject(projectId: number, name: string) {
        await this.ensureReady();
        await this.prisma.project.update({
            where: { id: projectId },
            data: {
                name,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async setProjectStatus(projectId: number, status: ProjectStatus) {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        await this.prisma.project.update({
            where: { id: projectId },
            data: {
                status,
                updatedAt: now,
                archivedAt: status === "archived" ? now : null,
            },
        });
    }

    async updateProjectDefaults(
        projectId: number,
        defaults: {
            defaultModel?: string | null;
            defaultReasoningEffort?: ModelReasoningEffort | null;
            defaultApprovalPolicy?: ApprovalMode | null;
            defaultSandboxMode?: SandboxMode | null;
            defaultWebSearchMode?: WebSearchMode | null;
            defaultNetworkAccessEnabled?: boolean;
        },
    ) {
        await this.ensureReady();
        const existing = await this.prisma.project.findUnique({
            where: { id: projectId },
        });
        if (!existing) throw new Error("project not found");

        await this.prisma.project.update({
            where: { id: projectId },
            data: {
                defaultModel:
                    defaults.defaultModel !== undefined
                        ? defaults.defaultModel
                        : existing.defaultModel,
                defaultReasoningEffort:
                    defaults.defaultReasoningEffort !== undefined
                        ? defaults.defaultReasoningEffort
                        : existing.defaultReasoningEffort,
                defaultApprovalPolicy:
                    defaults.defaultApprovalPolicy !== undefined
                        ? defaults.defaultApprovalPolicy
                        : existing.defaultApprovalPolicy,
                defaultSandboxMode:
                    defaults.defaultSandboxMode !== undefined
                        ? defaults.defaultSandboxMode
                        : existing.defaultSandboxMode,
                defaultWebSearchMode:
                    defaults.defaultWebSearchMode !== undefined
                        ? defaults.defaultWebSearchMode
                        : existing.defaultWebSearchMode,
                defaultNetworkAccessEnabled:
                    typeof defaults.defaultNetworkAccessEnabled === "boolean"
                        ? defaults.defaultNetworkAccessEnabled
                        : existing.defaultNetworkAccessEnabled,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async getProjectThread(
        discordThreadId: string,
    ): Promise<ProjectThread | undefined> {
        await this.ensureReady();
        const row = await this.prisma.projectThread.findUnique({
            where: { discordThreadId },
        });
        if (!row || !isProjectThreadStatus(row.status)) return undefined;
        return toProjectThread(row);
    }

    async ensureProjectThread(
        input: EnsureProjectThreadInput,
    ): Promise<ProjectThread> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const thread = await this.prisma.projectThread.upsert({
            where: {
                discordThreadId: input.discordThreadId,
            },
            create: {
                discordThreadId: input.discordThreadId,
                guildId: input.guildId,
                projectId: input.projectId,
                parentChannelId: input.parentChannelId,
                codexThreadId: null,
                status: "active",
                createdBy: input.createdBy,
                createdAt: now,
                updatedAt: now,
                lastMessageAt: null,
            },
            update: {
                guildId: input.guildId,
                projectId: input.projectId,
                parentChannelId: input.parentChannelId,
                updatedAt: now,
            },
        });

        const existingSettings = await this.prisma.threadSetting.findUnique({
            where: {
                discordThreadId: input.discordThreadId,
            },
        });

        if (!existingSettings) {
            await this.prisma.threadSetting.create({
                data: {
                    discordThreadId: input.discordThreadId,
                    model: null,
                    reasoningEffort: null,
                    approvalPolicy: null,
                    sandboxMode: null,
                    webSearchMode: null,
                    networkAccessEnabled: null,
                    workspaceOverridePath: null,
                    additionalDirectoriesJson: "[]",
                    updatedBy: input.createdBy,
                    updatedAt: now,
                },
            });
        }

        return toProjectThread(thread);
    }

    async setProjectThreadStatus(
        discordThreadId: string,
        status: ProjectThreadStatus,
    ) {
        await this.ensureReady();
        await this.prisma.projectThread.updateMany({
            where: { discordThreadId },
            data: {
                status,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async touchProjectThread(discordThreadId: string, timestamp = Date.now()) {
        await this.ensureReady();
        const ts = toDbTimestamp(timestamp);
        await this.prisma.projectThread.updateMany({
            where: { discordThreadId },
            data: {
                lastMessageAt: ts,
                updatedAt: ts,
            },
        });
    }

    async setProjectThreadCodexThreadId(
        discordThreadId: string,
        codexThreadId: string | null,
    ) {
        await this.ensureReady();
        await this.prisma.projectThread.updateMany({
            where: { discordThreadId },
            data: {
                codexThreadId,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async getThreadSettings(
        discordThreadId: string,
    ): Promise<ThreadSettings | undefined> {
        await this.ensureReady();
        const row = await this.prisma.threadSetting.findUnique({
            where: { discordThreadId },
        });
        if (!row) return undefined;
        return toThreadSettings(row);
    }

    async setThreadSettings(
        input: SetThreadSettingsInput,
    ): Promise<ThreadSettings> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());
        const existing = await this.prisma.threadSetting.findUnique({
            where: { discordThreadId: input.discordThreadId },
        });
        const parsedExisting = existing
            ? parseThreadSettingState(existing)
            : {
                  model: null,
                  reasoningEffort: null,
                  approvalPolicy: null,
                  sandboxMode: null,
                  webSearchMode: null,
                  networkAccessEnabled: null,
                  workspaceOverridePath: null,
                  additionalDirectories: [] as string[],
              };

        const resolved = {
            model: input.model ?? parsedExisting.model,
            reasoningEffort:
                input.reasoningEffort ?? parsedExisting.reasoningEffort,
            approvalPolicy:
                input.approvalPolicy ?? parsedExisting.approvalPolicy,
            sandboxMode: input.sandboxMode ?? parsedExisting.sandboxMode,
            webSearchMode: input.webSearchMode ?? parsedExisting.webSearchMode,
            networkAccessEnabled:
                typeof input.networkAccessEnabled === "boolean"
                    ? input.networkAccessEnabled
                    : input.networkAccessEnabled === null
                      ? null
                      : parsedExisting.networkAccessEnabled,
            workspaceOverridePath:
                input.workspaceOverridePath === undefined
                    ? parsedExisting.workspaceOverridePath
                    : input.workspaceOverridePath,
            additionalDirectories:
                input.additionalDirectories ??
                parsedExisting.additionalDirectories,
        };

        const row = await this.prisma.threadSetting.upsert({
            where: { discordThreadId: input.discordThreadId },
            create: {
                discordThreadId: input.discordThreadId,
                model: resolved.model,
                reasoningEffort: resolved.reasoningEffort,
                approvalPolicy: resolved.approvalPolicy,
                sandboxMode: resolved.sandboxMode,
                webSearchMode: resolved.webSearchMode,
                networkAccessEnabled: resolved.networkAccessEnabled,
                workspaceOverridePath: resolved.workspaceOverridePath,
                additionalDirectoriesJson: JSON.stringify(
                    resolved.additionalDirectories,
                ),
                updatedBy: input.updatedBy,
                updatedAt: now,
            },
            update: {
                model: resolved.model,
                reasoningEffort: resolved.reasoningEffort,
                approvalPolicy: resolved.approvalPolicy,
                sandboxMode: resolved.sandboxMode,
                webSearchMode: resolved.webSearchMode,
                networkAccessEnabled: resolved.networkAccessEnabled,
                workspaceOverridePath: resolved.workspaceOverridePath,
                additionalDirectoriesJson: JSON.stringify(
                    resolved.additionalDirectories,
                ),
                updatedBy: input.updatedBy,
                updatedAt: now,
            },
        });

        return toThreadSettings(row);
    }

    async getRunJobByMessageId(messageId: string): Promise<RunJob | undefined> {
        await this.ensureReady();
        const row = await this.prisma.runJob.findUnique({
            where: { messageId },
        });

        if (!row || !isRunJobStatus(row.status)) return undefined;
        return toRunJob(row);
    }

    async addOrUpdateRunJob(input: AddRunJobInput): Promise<RunJob> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const existing = await this.prisma.runJob.findUnique({
            where: { messageId: input.messageId },
        });

        if (existing?.status === "done") {
            return toRunJob(existing);
        }

        if (existing) {
            const row = await this.prisma.runJob.update({
                where: { messageId: input.messageId },
                data: {
                    guildId: input.guildId,
                    channelId: input.channelId,
                    discordThreadId: input.discordThreadId,
                    authorId: input.authorId,
                    status: "pending",
                    errorMessage: null,
                    updatedAt: now,
                    startedAt: null,
                    finishedAt: null,
                },
            });
            return toRunJob(row);
        }

        const row = await this.prisma.runJob.create({
            data: {
                guildId: input.guildId,
                channelId: input.channelId,
                discordThreadId: input.discordThreadId,
                messageId: input.messageId,
                authorId: input.authorId,
                status: "pending",
                attemptCount: 0,
                responseMessageIds: null,
                errorMessage: null,
                createdAt: now,
                updatedAt: now,
                startedAt: null,
                finishedAt: null,
            },
        });

        return toRunJob(row);
    }

    async markRunJobProcessing(messageId: string): Promise<RunJob | undefined> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        await this.prisma.runJob.updateMany({
            where: { messageId },
            data: {
                status: "processing",
                attemptCount: {
                    increment: 1,
                },
                updatedAt: now,
                startedAt: now,
                errorMessage: null,
            },
        });

        return this.getRunJobByMessageId(messageId);
    }

    async markRunJobDone(messageId: string, responseMessageIds: string[]) {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        await this.prisma.runJob.updateMany({
            where: { messageId },
            data: {
                status: "done",
                responseMessageIds: JSON.stringify(responseMessageIds),
                errorMessage: null,
                updatedAt: now,
                finishedAt: now,
            },
        });
    }

    async markRunJobFailed(messageId: string, errorMessage: string) {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        await this.prisma.runJob.updateMany({
            where: { messageId },
            data: {
                status: "failed",
                errorMessage,
                updatedAt: now,
                finishedAt: now,
            },
        });
    }

    async recoverStaleProcessingJobs(maxAgeMs: number) {
        await this.ensureReady();
        const now = Date.now();
        const threshold = now - maxAgeMs;

        await this.prisma.runJob.updateMany({
            where: {
                status: "processing",
                startedAt: {
                    lte: toDbTimestamp(threshold),
                },
            },
            data: {
                status: "pending",
                updatedAt: toDbTimestamp(now),
                startedAt: null,
                errorMessage: "Recovered from restart",
            },
        });
    }

    async listRunJobsByStatuses(
        statuses: RunJobStatus[],
        options?: { limit?: number },
    ): Promise<RunJob[]> {
        await this.ensureReady();
        if (statuses.length === 0) return [];

        const limit =
            typeof options?.limit === "number" && options.limit > 0
                ? options.limit
                : 100;

        const rows = await this.prisma.runJob.findMany({
            where: {
                status: {
                    in: statuses,
                },
            },
            orderBy: {
                createdAt: "asc",
            },
            take: limit,
        });

        return rows
            .filter((row) => isRunJobStatus(row.status))
            .map((row) => toRunJob(row));
    }

    async getRunJobStatusSummary(): Promise<Record<RunJobStatus, number>> {
        await this.ensureReady();
        const summary: Record<RunJobStatus, number> = {
            pending: 0,
            processing: 0,
            done: 0,
            failed: 0,
        };

        const rows = await this.prisma.runJob.groupBy({
            by: ["status"],
            _count: {
                status: true,
            },
        });

        for (const row of rows) {
            if (isRunJobStatus(row.status)) {
                summary[row.status] = row._count.status;
            }
        }

        return summary;
    }

    async createManagerAction(
        input: CreateManagerActionInput,
    ): Promise<ManagerActionRecord> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const row = await this.prisma.managerAction.create({
            data: {
                guildId: input.guildId,
                requestedBy: input.requestedBy,
                requestMessageId: input.requestMessageId,
                planJson: input.planJson,
                status: "pending_confirmation",
                confirmationMessageId: null,
                errorMessage: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: toDbTimestamp(input.expiresAt),
                executedAt: null,
            },
        });

        return toManagerActionRecord(row);
    }

    async getManagerActionById(
        id: number,
    ): Promise<ManagerActionRecord | undefined> {
        await this.ensureReady();
        const row = await this.prisma.managerAction.findUnique({
            where: { id },
        });

        if (!row || !isManagerActionStatus(row.status)) return undefined;
        return toManagerActionRecord(row);
    }

    async setManagerActionConfirmationMessageId(id: number, messageId: string) {
        await this.ensureReady();
        await this.prisma.managerAction.updateMany({
            where: { id },
            data: {
                confirmationMessageId: messageId,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async markManagerActionConfirmed(id: number) {
        await this.updateManagerActionStatus(id, "confirmed");
    }

    async markManagerActionRejected(id: number) {
        await this.updateManagerActionStatus(id, "rejected");
    }

    async markManagerActionExecuted(id: number) {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        await this.prisma.managerAction.updateMany({
            where: { id },
            data: {
                status: "executed",
                updatedAt: now,
                executedAt: now,
            },
        });
    }

    async markManagerActionFailed(id: number, errorMessage: string) {
        await this.ensureReady();
        await this.prisma.managerAction.updateMany({
            where: { id },
            data: {
                status: "failed",
                errorMessage,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }

    async expireManagerActions(now = Date.now()): Promise<number> {
        await this.ensureReady();
        const result = await this.prisma.managerAction.updateMany({
            where: {
                status: "pending_confirmation",
                expiresAt: {
                    lte: toDbTimestamp(now),
                },
            },
            data: {
                status: "expired",
                updatedAt: toDbTimestamp(now),
            },
        });

        return result.count;
    }

    private async updateManagerActionStatus(
        id: number,
        status: ManagerActionStatus,
    ) {
        await this.ensureReady();
        await this.prisma.managerAction.updateMany({
            where: { id },
            data: {
                status,
                updatedAt: toDbTimestamp(Date.now()),
            },
        });
    }
}
