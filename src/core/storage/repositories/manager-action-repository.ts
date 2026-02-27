import type { PrismaClient } from "../../../generated/prisma/client.js";
import {
    isManagerActionStatus,
    toDbTimestamp,
    toManagerActionRecord,
} from "../state-mappers.js";
import type {
    CreateManagerActionInput,
    ManagerActionRecord,
    ManagerActionStatus,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class ManagerActionRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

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
