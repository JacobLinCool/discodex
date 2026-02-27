import { PermissionFlagsBits, type Client, type Message } from "discord.js";
import { formatError } from "../errors.js";
import type { BotStateStore, GuildInstallation } from "../storage/state.js";
import { truncateForDiscord } from "./bot-helpers.js";
import { errorEmbed } from "./embeds.js";

type ManagerControllerLike = {
    handleManagerActionButton: (
        interaction: import("discord.js").ButtonInteraction,
    ) => Promise<void>;
    handleManagerMessage: (
        message: Message<true>,
        installation: GuildInstallation,
    ) => Promise<void>;
};

export function registerBotEventHandlers(args: {
    client: Client;
    logger: import("winston").Logger;
    stateStore: BotStateStore;
    managerController: ManagerControllerLike;
    handleSlashCommand: (
        interaction: import("discord.js").ChatInputCommandInteraction,
    ) => Promise<void>;
    handleProjectThreadMessage: (
        message: Message<true>,
        installation: GuildInstallation,
    ) => Promise<void>;
    registerCommands: () => Promise<void>;
    recoverPendingJobs: () => Promise<void>;
}) {
    const {
        client,
        logger,
        stateStore,
        managerController,
        handleSlashCommand,
        handleProjectThreadMessage,
        registerCommands,
        recoverPendingJobs,
    } = args;

    client.on("interactionCreate", async (interaction) => {
        try {
            if (interaction.isChatInputCommand()) {
                await handleSlashCommand(interaction);
                return;
            }

            if (interaction.isButton()) {
                await managerController.handleManagerActionButton(interaction);
            }
        } catch (error) {
            const reason = formatError(error);
            logger.error("Interaction handler failed", {
                type: interaction.type,
                error: reason,
            });

            if (interaction.isRepliable()) {
                const embed = errorEmbed(
                    "Unexpected Error",
                    truncateForDiscord(reason, 1024),
                );
                embed.addFields({
                    name: "What to Try",
                    value: "If this persists, contact a server admin.",
                    inline: false,
                });
                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                } else {
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                }
            }
        }
    });

    client.on("threadCreate", async (thread) => {
        try {
            if (!thread.guildId) return;
            if (!thread.parentId) return;

            const project = await stateStore.getProjectByChannelId(
                thread.parentId,
            );
            if (!project || project.guildId !== thread.guildId) return;

            await stateStore.ensureProjectThread({
                discordThreadId: thread.id,
                guildId: thread.guildId,
                projectId: project.id,
                parentChannelId: thread.parentId,
                createdBy: thread.ownerId ?? client.user?.id ?? "system",
            });
        } catch (error) {
            logger.error("threadCreate handler failed", {
                threadId: thread.id,
                error: formatError(error),
            });
        }
    });

    client.on("messageCreate", async (message) => {
        try {
            if (message.author.bot) return;
            if (!message.inGuild()) return;

            const installation = await stateStore.getGuildInstallation(
                message.guildId,
            );
            if (!installation) return;

            if (message.channelId === installation.managerChannelId) {
                await managerController.handleManagerMessage(
                    message,
                    installation,
                );
                return;
            }

            if (message.channel.isThread()) {
                await handleProjectThreadMessage(message, installation);
            }
        } catch (error) {
            logger.error("messageCreate handler failed", {
                messageId: message.id,
                error: formatError(error),
            });
        }
    });

    client.once("clientReady", async () => {
        logger.info("Bot ready", { tag: client.user?.tag });

        if (client.user) {
            const invitePermissions =
                PermissionFlagsBits.ViewChannel |
                PermissionFlagsBits.SendMessages |
                PermissionFlagsBits.SendMessagesInThreads |
                PermissionFlagsBits.ReadMessageHistory |
                PermissionFlagsBits.UseApplicationCommands |
                PermissionFlagsBits.ManageChannels |
                PermissionFlagsBits.ManageRoles |
                PermissionFlagsBits.CreatePublicThreads |
                PermissionFlagsBits.CreatePrivateThreads |
                PermissionFlagsBits.ManageThreads |
                PermissionFlagsBits.AttachFiles |
                PermissionFlagsBits.EmbedLinks;
            const inviteLink = `https://discord.com/oauth2/authorize?client_id=${client.user.id}&scope=bot%20applications.commands&permissions=${invitePermissions}`;
            console.log(`Invite this bot with: ${inviteLink}`);
        }

        await registerCommands();
        logger.info(
            "Loaded queue summary",
            await stateStore.getRunJobStatusSummary(),
        );
        await recoverPendingJobs();
    });
}
