import type { PrismaClient } from "../../../generated/prisma/client.js";
import {
    isProjectThreadStatus,
    parseThreadSettingState,
    toDbTimestamp,
    toProjectThread,
    toThreadSettings,
} from "../state-mappers.js";
import type {
    EnsureProjectThreadInput,
    ProjectThread,
    ProjectThreadStatus,
    SetThreadSettingsInput,
    ThreadSettings,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class ThreadRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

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
                    worktreeName: null,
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
                  worktreeName: null,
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
            worktreeName:
                input.worktreeName === undefined
                    ? parsedExisting.worktreeName
                    : input.worktreeName,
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
                worktreeName: resolved.worktreeName,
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
                worktreeName: resolved.worktreeName,
                additionalDirectoriesJson: JSON.stringify(
                    resolved.additionalDirectories,
                ),
                updatedBy: input.updatedBy,
                updatedAt: now,
            },
        });

        return toThreadSettings(row);
    }
}
