import type { PrismaClient } from "../../../generated/prisma/client.js";
import {
    CAPABILITY_DEFINITIONS,
    DEFAULT_USER_POLICY,
    getCapabilityDefinition,
    getPolicyValue,
    type CapabilityKey,
    type UserPolicy,
} from "../../access-policy.js";
import {
    toAccessAuditLog,
    toDbTimestamp,
    toUserGroupPolicy,
} from "../state-mappers.js";
import type {
    AccessAuditLog,
    UpsertUserGroupPolicyInput,
    UserGroupPolicy,
} from "../state-types.js";

type EnsureReady = () => Promise<void>;

export class PolicyRepository {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly ensureReady: EnsureReady,
    ) {}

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

        const resolved = {} as UserPolicy;
        for (const definition of CAPABILITY_DEFINITIONS) {
            const field = definition.policyField;
            const fromInput = input[field];
            const fromExisting = existing?.[field];
            resolved[field] =
                fromInput ?? fromExisting ?? DEFAULT_USER_POLICY[field];
        }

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
        const definition = getCapabilityDefinition(capability);
        const input = {
            guildId,
            updatedBy,
        } as UpsertUserGroupPolicyInput;
        input[definition.policyField] = enabled;
        return this.upsertUserGroupPolicy(input);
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
    }): Promise<AccessAuditLog> {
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
}
