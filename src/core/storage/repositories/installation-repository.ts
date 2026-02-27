import type { PrismaClient } from "../../../generated/prisma/client.js";
import { toDbTimestamp, toGuildInstallation } from "../state-mappers.js";
import type {
    GuildInstallation,
    SetGuildRoleMappingInput,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class InstallationRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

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
}
