import { PermissionFlagsBits, type GuildMember } from "discord.js";
import {
    CAPABILITY_DEFINITIONS,
    DEFAULT_USER_POLICY,
    getPolicyValue,
    type AccessDecision,
    type CapabilityKey,
    type UserPolicy,
} from "../access-policy.js";
import type { GuildInstallation, UserGroupPolicy } from "../storage/state.js";

export function isDiscordAdmin(member: GuildMember | null): boolean {
    if (!member) return false;
    return (
        member.permissions.has(PermissionFlagsBits.Administrator) ||
        member.permissions.has(PermissionFlagsBits.ManageGuild)
    );
}

export function getEffectivePolicy(
    policy: UserGroupPolicy | undefined,
): UserPolicy {
    return policy ?? DEFAULT_USER_POLICY;
}

export function resolveAccessDecision(args: {
    capability: CapabilityKey;
    member: GuildMember | null;
    guildOwnerId: string;
    installation: GuildInstallation;
    policy: UserGroupPolicy | undefined;
}): AccessDecision {
    if (
        isBotAdminPrincipal(
            args.member,
            args.guildOwnerId,
            args.installation.adminRoleId,
        )
    ) {
        if (args.member?.id === args.guildOwnerId) {
            return {
                allowed: true,
                reason: "Guild owner has full bot access.",
                source: "guild_owner",
            };
        }
        if (isDiscordAdmin(args.member)) {
            return {
                allowed: true,
                reason: "Discord administrator has full bot access.",
                source: "discord_admin",
            };
        }
        return {
            allowed: true,
            reason: "Member has discodex admin role.",
            source: "admin_role",
        };
    }

    if (!args.member?.roles.cache.has(args.installation.userRoleId)) {
        return {
            allowed: false,
            reason: "Member does not have discodex user role.",
            source: "missing_user_role",
        };
    }

    const policy = getEffectivePolicy(args.policy);
    const allowed = getPolicyValue(policy, args.capability);
    return {
        allowed,
        reason: allowed
            ? `User policy allows ${args.capability}.`
            : `User policy denies ${args.capability}.`,
        source: "user_policy",
    };
}

export function isBotAdminPrincipal(
    member: GuildMember | null,
    guildOwnerId: string,
    adminRoleId: string,
): boolean {
    if (!member) return false;
    if (member.id === guildOwnerId) return true;
    if (isDiscordAdmin(member)) return true;
    return member.roles.cache.has(adminRoleId);
}

export function formatUserPolicyForDisplay(policy: UserPolicy): string {
    return CAPABILITY_DEFINITIONS.map(
        ({ key, policyField }) =>
            `- ${key}: ${policy[policyField] ? "on" : "off"}`,
    ).join("\n");
}
