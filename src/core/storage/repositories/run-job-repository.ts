import type { PrismaClient } from "../../../generated/prisma/client.js";
import { isRunJobStatus, toDbTimestamp, toRunJob } from "../state-mappers.js";
import type {
    AddRunJobInput,
    RunJob,
    RunJobStatus,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class RunJobRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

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
}
