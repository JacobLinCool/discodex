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
import type { CapabilityKey } from "../access-policy.js";
import { InstallationRepository } from "./repositories/installation-repository.js";
import { ManagerActionRepository } from "./repositories/manager-action-repository.js";
import { PolicyRepository } from "./repositories/policy-repository.js";
import { ProjectRepository } from "./repositories/project-repository.js";
import { RunJobRepository } from "./repositories/run-job-repository.js";
import { ThreadRepository } from "./repositories/thread-repository.js";
import { toSqliteDatasourceUrl } from "./state-mappers.js";
import type {
    AddRunJobInput,
    CreateManagerActionInput,
    CreateProjectInput,
    EnsureProjectThreadInput,
    GuildInstallation,
    ManagerActionRecord,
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

// Prisma-backed persistence facade for guild install, project/thread state, and queue jobs.
export class BotStateStore {
    private readonly prisma: PrismaClient;
    private readonly ready: Promise<void>;

    private readonly installations: InstallationRepository;
    private readonly policies: PolicyRepository;
    private readonly projects: ProjectRepository;
    private readonly threads: ThreadRepository;
    private readonly runJobs: RunJobRepository;
    private readonly managerActions: ManagerActionRepository;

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

        const ensureReady = this.ensureReady.bind(this);
        this.installations = new InstallationRepository(
            this.prisma,
            ensureReady,
        );
        this.policies = new PolicyRepository(this.prisma, ensureReady);
        this.projects = new ProjectRepository(this.prisma, ensureReady);
        this.threads = new ThreadRepository(this.prisma, ensureReady);
        this.runJobs = new RunJobRepository(this.prisma, ensureReady);
        this.managerActions = new ManagerActionRepository(
            this.prisma,
            ensureReady,
        );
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
            await this.prisma.$queryRawUnsafe(
                `SELECT id, workspace_id FROM projects LIMIT 1;`,
            );
            await this.prisma.$queryRawUnsafe(
                `SELECT discord_thread_id, worktree_name FROM thread_settings LIMIT 1;`,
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
        return this.installations.getGuildInstallation(guildId);
    }

    async upsertGuildInstallation(input: {
        guildId: string;
        categoryId: string;
        managerChannelId: string;
        adminRoleId: string;
        userRoleId: string;
    }): Promise<GuildInstallation> {
        return this.installations.upsertGuildInstallation(input);
    }

    async setGuildRoleMapping(input: SetGuildRoleMappingInput) {
        return this.installations.setGuildRoleMapping(input);
    }

    async setGuildManagerCodexThreadId(guildId: string, codexThreadId: string) {
        return this.installations.setGuildManagerCodexThreadId(
            guildId,
            codexThreadId,
        );
    }

    async setGuildManagerDebugEnabled(guildId: string, enabled: boolean) {
        return this.installations.setGuildManagerDebugEnabled(guildId, enabled);
    }

    async getUserGroupPolicy(
        guildId: string,
    ): Promise<UserGroupPolicy | undefined> {
        return this.policies.getUserGroupPolicy(guildId);
    }

    async upsertUserGroupPolicy(
        input: UpsertUserGroupPolicyInput,
    ): Promise<UserGroupPolicy> {
        return this.policies.upsertUserGroupPolicy(input);
    }

    async resetUserGroupPolicy(guildId: string, updatedBy: string) {
        return this.policies.resetUserGroupPolicy(guildId, updatedBy);
    }

    async setUserPolicyCapability(
        guildId: string,
        capability: CapabilityKey,
        enabled: boolean,
        updatedBy: string,
    ) {
        return this.policies.setUserPolicyCapability(
            guildId,
            capability,
            enabled,
            updatedBy,
        );
    }

    async getUserPolicyCapability(
        guildId: string,
        capability: CapabilityKey,
    ): Promise<boolean> {
        return this.policies.getUserPolicyCapability(guildId, capability);
    }

    async appendAccessAuditLog(input: {
        guildId: string;
        actorId: string;
        capability: CapabilityKey;
        allowed: boolean;
        source: string;
        context: string;
    }) {
        return this.policies.appendAccessAuditLog(input);
    }

    async createProject(input: CreateProjectInput): Promise<Project> {
        return this.projects.createProject(input);
    }

    async getProjectByChannelId(
        channelId: string,
    ): Promise<Project | undefined> {
        return this.projects.getProjectByChannelId(channelId);
    }

    async getProjectById(projectId: number): Promise<Project | undefined> {
        return this.projects.getProjectById(projectId);
    }

    async getProjectByWorkspaceId(
        workspaceId: string,
    ): Promise<Project | undefined> {
        return this.projects.getProjectByWorkspaceId(workspaceId);
    }

    async findProjectByGuildAndName(
        guildId: string,
        projectName: string,
    ): Promise<Project | undefined> {
        return this.projects.findProjectByGuildAndName(guildId, projectName);
    }

    async listProjectsByGuild(
        guildId: string,
        options?: { includeArchived?: boolean },
    ): Promise<Project[]> {
        return this.projects.listProjectsByGuild(guildId, options);
    }

    async renameProject(projectId: number, name: string) {
        return this.projects.renameProject(projectId, name);
    }

    async setProjectStatus(projectId: number, status: ProjectStatus) {
        return this.projects.setProjectStatus(projectId, status);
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
        return this.projects.updateProjectDefaults(projectId, defaults);
    }

    async getProjectThread(
        discordThreadId: string,
    ): Promise<ProjectThread | undefined> {
        return this.threads.getProjectThread(discordThreadId);
    }

    async ensureProjectThread(
        input: EnsureProjectThreadInput,
    ): Promise<ProjectThread> {
        return this.threads.ensureProjectThread(input);
    }

    async setProjectThreadStatus(
        discordThreadId: string,
        status: ProjectThreadStatus,
    ) {
        return this.threads.setProjectThreadStatus(discordThreadId, status);
    }

    async touchProjectThread(discordThreadId: string, timestamp = Date.now()) {
        return this.threads.touchProjectThread(discordThreadId, timestamp);
    }

    async setProjectThreadCodexThreadId(
        discordThreadId: string,
        codexThreadId: string | null,
    ) {
        return this.threads.setProjectThreadCodexThreadId(
            discordThreadId,
            codexThreadId,
        );
    }

    async getThreadSettings(
        discordThreadId: string,
    ): Promise<ThreadSettings | undefined> {
        return this.threads.getThreadSettings(discordThreadId);
    }

    async setThreadSettings(
        input: SetThreadSettingsInput,
    ): Promise<ThreadSettings> {
        return this.threads.setThreadSettings(input);
    }

    async getRunJobByMessageId(messageId: string): Promise<RunJob | undefined> {
        return this.runJobs.getRunJobByMessageId(messageId);
    }

    async addOrUpdateRunJob(input: AddRunJobInput): Promise<RunJob> {
        return this.runJobs.addOrUpdateRunJob(input);
    }

    async markRunJobProcessing(messageId: string): Promise<RunJob | undefined> {
        return this.runJobs.markRunJobProcessing(messageId);
    }

    async markRunJobDone(messageId: string, responseMessageIds: string[]) {
        return this.runJobs.markRunJobDone(messageId, responseMessageIds);
    }

    async markRunJobFailed(messageId: string, errorMessage: string) {
        return this.runJobs.markRunJobFailed(messageId, errorMessage);
    }

    async recoverStaleProcessingJobs(maxAgeMs: number) {
        return this.runJobs.recoverStaleProcessingJobs(maxAgeMs);
    }

    async listRunJobsByStatuses(
        statuses: RunJobStatus[],
        options?: { limit?: number },
    ): Promise<RunJob[]> {
        return this.runJobs.listRunJobsByStatuses(statuses, options);
    }

    async getRunJobStatusSummary(): Promise<Record<RunJobStatus, number>> {
        return this.runJobs.getRunJobStatusSummary();
    }

    async createManagerAction(
        input: CreateManagerActionInput,
    ): Promise<ManagerActionRecord> {
        return this.managerActions.createManagerAction(input);
    }

    async getManagerActionById(
        id: number,
    ): Promise<ManagerActionRecord | undefined> {
        return this.managerActions.getManagerActionById(id);
    }

    async setManagerActionConfirmationMessageId(id: number, messageId: string) {
        return this.managerActions.setManagerActionConfirmationMessageId(
            id,
            messageId,
        );
    }

    async markManagerActionConfirmed(id: number) {
        return this.managerActions.markManagerActionConfirmed(id);
    }

    async markManagerActionRejected(id: number) {
        return this.managerActions.markManagerActionRejected(id);
    }

    async markManagerActionExecuted(id: number) {
        return this.managerActions.markManagerActionExecuted(id);
    }

    async markManagerActionFailed(id: number, errorMessage: string) {
        return this.managerActions.markManagerActionFailed(id, errorMessage);
    }

    async expireManagerActions(now = Date.now()): Promise<number> {
        return this.managerActions.expireManagerActions(now);
    }
}
