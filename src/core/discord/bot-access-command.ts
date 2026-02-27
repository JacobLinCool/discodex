import type { ChatInputCommandInteraction } from "discord.js";
import { isCapabilityKey } from "../access-policy.js";
import { BotStateStore, type UserGroupPolicy } from "../storage/state.js";
import {
    formatUserPolicyForDisplay,
    isBotAdminPrincipal,
} from "./access-control.js";
import { formatRoleMention, truncateForDiscord } from "./bot-helpers.js";
import { errorEmbed, infoEmbed, successEmbed, warningEmbed } from "./embeds.js";
import { resolveGuildCommandContext } from "./interaction-context.js";

// /access command handlers for role mapping and guild-level policy toggles.
export function createAccessCommandHandler(deps: {
    stateStore: BotStateStore;
    getGuildPolicy: (guildId: string) => Promise<UserGroupPolicy>;
}) {
    return async function handleAccessCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        const context = await resolveGuildCommandContext({
            interaction,
            stateStore: deps.stateStore,
        });
        if (!context) {
            return;
        }
        const { guild, guildId, installation, member } = context;

        const isAdmin = isBotAdminPrincipal(
            member,
            guild.ownerId,
            installation.adminRoleId,
        );
        if (!isAdmin) {
            const denyEmbed = warningEmbed(
                "Permission Denied",
                "Only Discodex admins can manage access policy.",
            );
            await interaction.reply({
                embeds: [denyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        const policy = await deps.getGuildPolicy(guildId);
        const subcommand = interaction.options.getSubcommand();
        const group = interaction.options.getSubcommandGroup(false);

        if (subcommand === "status") {
            const embed = infoEmbed("Access Control Status");
            embed.addFields(
                {
                    name: "Admin Role",
                    value: formatRoleMention(installation.adminRoleId),
                    inline: true,
                },
                {
                    name: "User Role",
                    value: formatRoleMention(installation.userRoleId),
                    inline: true,
                },
                {
                    name: "User Policy",
                    value: formatUserPolicyForDisplay(policy),
                    inline: false,
                },
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "role" && subcommand === "set") {
            const groupName = interaction.options.getString("group", true);
            const role = interaction.options.getRole("role", true);

            const updated =
                groupName === "admin"
                    ? await deps.stateStore.setGuildRoleMapping({
                          guildId,
                          adminRoleId: role.id,
                      })
                    : await deps.stateStore.setGuildRoleMapping({
                          guildId,
                          userRoleId: role.id,
                      });

            await deps.stateStore.appendAccessAuditLog({
                guildId,
                actorId: interaction.user.id,
                capability: "manager_mutate",
                allowed: true,
                source: "admin_role",
                context: `access_role_set:${groupName}:${role.id}`,
            });

            const roleEmbed = successEmbed(
                "Role Updated",
                groupName === "admin"
                    ? `Admin role mapped to ${formatRoleMention(updated.adminRoleId)}.`
                    : `User role mapped to ${formatRoleMention(updated.userRoleId)}.`,
            );
            await interaction.reply({
                embeds: [roleEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "policy" && subcommand === "view") {
            const policyEmbed = infoEmbed("User Policy");
            policyEmbed.addFields({
                name: "Capabilities",
                value: formatUserPolicyForDisplay(policy),
                inline: false,
            });
            await interaction.reply({
                embeds: [policyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "policy" && subcommand === "set") {
            const capabilityRaw = interaction.options.getString(
                "capability",
                true,
            );
            const mode = interaction.options.getString("mode", true);

            if (!isCapabilityKey(capabilityRaw)) {
                await interaction.reply({
                    embeds: [errorEmbed("Invalid Capability", `\`${capabilityRaw}\` is not a recognized capability.`)],
                    flags: ["Ephemeral"],
                });
                return;
            }

            const enabled = mode === "on";
            await deps.stateStore.setUserPolicyCapability(
                guildId,
                capabilityRaw,
                enabled,
                interaction.user.id,
            );

            await deps.stateStore.appendAccessAuditLog({
                guildId,
                actorId: interaction.user.id,
                capability: capabilityRaw,
                allowed: enabled,
                source: "admin_role",
                context: `access_policy_set:${mode}`,
            });

            const updated = await deps.getGuildPolicy(guildId);
            const setEmbed = successEmbed(
                "Policy Updated",
                `Capability \`${capabilityRaw}\` set to **${enabled ? "on" : "off"}**.`,
            );
            setEmbed.addFields({
                name: "User Policy",
                value: formatUserPolicyForDisplay(updated),
                inline: false,
            });
            await interaction.reply({
                embeds: [setEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "policy" && subcommand === "reset") {
            const updated = await deps.stateStore.resetUserGroupPolicy(
                guildId,
                interaction.user.id,
            );

            await deps.stateStore.appendAccessAuditLog({
                guildId,
                actorId: interaction.user.id,
                capability: "manager_mutate",
                allowed: true,
                source: "admin_role",
                context: "access_policy_reset",
            });

            const resetEmbed = successEmbed(
                "Policy Reset",
                "Guild user policy has been reset to defaults.",
            );
            resetEmbed.addFields({
                name: "User Policy",
                value: formatUserPolicyForDisplay(updated),
                inline: false,
            });
            await interaction.reply({
                embeds: [resetEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        await interaction.reply({
            embeds: [warningEmbed("Unknown Subcommand", `Unsupported \`/access\` target: \`${group ?? "root"} ${subcommand}\``)],
            flags: ["Ephemeral"],
        });
    };
}
