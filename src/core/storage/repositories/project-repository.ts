import type {
    ApprovalMode,
    ModelReasoningEffort,
    SandboxMode,
    WebSearchMode,
} from "@openai/codex-sdk";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import { isProjectStatus, toDbTimestamp, toProject } from "../state-mappers.js";
import type {
    CreateProjectInput,
    Project,
    ProjectStatus,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class ProjectRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

    async createProject(input: CreateProjectInput): Promise<Project> {
        await this.ensureReady();
        const now = toDbTimestamp(Date.now());

        const row = await this.prisma.project.create({
            data: {
                guildId: input.guildId,
                channelId: input.channelId,
                name: input.name,
                slug: input.slug,
                workspaceId: input.workspaceId,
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

    async getProjectByWorkspaceId(
        workspaceId: string,
    ): Promise<Project | undefined> {
        await this.ensureReady();
        const row = await this.prisma.project.findUnique({
            where: { workspaceId },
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
}
