import type { ChatInputCommandInteraction } from "discord.js";
import { isCapabilityKey } from "../access-policy.js";
import { BotStateStore, type UserGroupPolicy } from "../storage/state.js";
import {
    formatUserPolicyForDisplay,
    isBotAdminPrincipal,
} from "./access-control.js";
import { formatRoleMention, truncateForDiscord } from "./bot-helpers.js";

// /access command handlers for role mapping and guild-level policy toggles.
export function createAccessCommandHandler(deps: {
    stateStore: BotStateStore;
    getGuildPolicy: (guildId: string) => Promise<UserGroupPolicy>;
}) {
    return async function handleAccessCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        if (
            !interaction.inGuild() ||
            !interaction.guildId ||
            !interaction.guild
        ) {
            await interaction.reply({
                content: "This command can only be used in a guild.",
                ephemeral: true,
            });
            return;
        }

        const installation = await deps.stateStore.getGuildInstallation(
            interaction.guildId,
        );
        if (!installation) {
            await interaction.reply({
                content: "Guild is not initialized. Run /init first.",
                ephemeral: true,
            });
            return;
        }

        const member = await interaction.guild.members
            .fetch(interaction.user.id)
            .catch(() => null);
        const isAdmin = isBotAdminPrincipal(
            member,
            interaction.guild.ownerId,
            installation.adminRoleId,
        );
        if (!isAdmin) {
            await interaction.reply({
                content: "Only discordex admins can manage access policy.",
                ephemeral: true,
            });
            return;
        }

        const policy = await deps.getGuildPolicy(interaction.guildId);
        const subcommand = interaction.options.getSubcommand();
        const group = interaction.options.getSubcommandGroup(false);

        if (subcommand === "status") {
            await interaction.reply({
                content: truncateForDiscord(
                    [
                        "Access status:",
                        `- admin_role: ${formatRoleMention(installation.adminRoleId)}`,
                        `- user_role: ${formatRoleMention(installation.userRoleId)}`,
                        "",
                        "User policy:",
                        formatUserPolicyForDisplay(policy),
                    ].join("\n"),
                ),
                ephemeral: true,
            });
            return;
        }

        if (group === "role" && subcommand === "set") {
            const groupName = interaction.options.getString("group", true);
            const role = interaction.options.getRole("role", true);

            const updated =
                groupName === "admin"
                    ? await deps.stateStore.setGuildRoleMapping({
                          guildId: interaction.guildId,
                          adminRoleId: role.id,
                      })
                    : await deps.stateStore.setGuildRoleMapping({
                          guildId: interaction.guildId,
                          userRoleId: role.id,
                      });

            await deps.stateStore.appendAccessAuditLog({
                guildId: interaction.guildId,
                actorId: interaction.user.id,
                capability: "manager_mutate",
                allowed: true,
                source: "admin_role",
                context: `access_role_set:${groupName}:${role.id}`,
            });

            await interaction.reply({
                content:
                    groupName === "admin"
                        ? `Admin role mapped to ${formatRoleMention(updated.adminRoleId)}.`
                        : `User role mapped to ${formatRoleMention(updated.userRoleId)}.`,
                ephemeral: true,
            });
            return;
        }

        if (group === "policy" && subcommand === "view") {
            await interaction.reply({
                content: truncateForDiscord(
                    [
                        "Guild user policy:",
                        formatUserPolicyForDisplay(policy),
                    ].join("\n"),
                ),
                ephemeral: true,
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
                    content: `Unsupported capability: ${capabilityRaw}`,
                    ephemeral: true,
                });
                return;
            }

            const enabled = mode === "on";
            await deps.stateStore.setUserPolicyCapability(
                interaction.guildId,
                capabilityRaw,
                enabled,
                interaction.user.id,
            );

            await deps.stateStore.appendAccessAuditLog({
                guildId: interaction.guildId,
                actorId: interaction.user.id,
                capability: capabilityRaw,
                allowed: enabled,
                source: "admin_role",
                context: `access_policy_set:${mode}`,
            });

            const updated = await deps.getGuildPolicy(interaction.guildId);
            await interaction.reply({
                content: truncateForDiscord(
                    [
                        `Capability \`${capabilityRaw}\` set to ${enabled ? "on" : "off"}.`,
                        "",
                        "User policy:",
                        formatUserPolicyForDisplay(updated),
                    ].join("\n"),
                ),
                ephemeral: true,
            });
            return;
        }

        if (group === "policy" && subcommand === "reset") {
            const updated = await deps.stateStore.resetUserGroupPolicy(
                interaction.guildId,
                interaction.user.id,
            );

            await deps.stateStore.appendAccessAuditLog({
                guildId: interaction.guildId,
                actorId: interaction.user.id,
                capability: "manager_mutate",
                allowed: true,
                source: "admin_role",
                context: "access_policy_reset",
            });

            await interaction.reply({
                content: truncateForDiscord(
                    [
                        "Guild user policy reset to defaults.",
                        "",
                        "User policy:",
                        formatUserPolicyForDisplay(updated),
                    ].join("\n"),
                ),
                ephemeral: true,
            });
            return;
        }

        await interaction.reply({
            content: `Unsupported /access target: ${group ?? "root"} ${subcommand}`,
            ephemeral: true,
        });
    };
}
