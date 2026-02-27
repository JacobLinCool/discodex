import {
    Client,
    GatewayIntentBits,
    Message,
    Partials,
    type AnyThreadChannel,
    type ChatInputCommandInteraction,
} from "discord.js";
import path from "node:path";
import { DEFAULT_USER_POLICY, type CapabilityKey } from "../access-policy.js";
import { createCodexProfileRuntime } from "../codex-home.js";
import type { AppConfig } from "../config.js";
import { formatError } from "../errors.js";
import { createAppLogger } from "../logger.js";
import {
    BotStateStore,
    type GuildInstallation,
    type UserGroupPolicy,
} from "../storage/state.js";
import { createManagedWorkspaceRuntime } from "../workspace/managed-workspace.js";
import { resolveAccessDecision } from "./access-control.js";
import { createAuthCommandHandler } from "./auth-command.js";
import { ensureDirectoryPath, truncateForDiscord } from "./bot-helpers.js";
import {
    createManagerController,
    type CapabilityCheckArgs,
} from "./bot-manager.js";
import { buildApplicationCommands } from "./commands.js";
import { infoEmbed, warningEmbed } from "./embeds.js";
import { registerBotEventHandlers } from "./event-handlers.js";
import { createRunJobProcessor } from "./run-job-processor.js";
import { createThreadCommandHandler } from "./thread-command.js";
import { createKeyedQueueRunner } from "./utils.js";

export function startBot(config: AppConfig) {
    const botWorkspaceRoot = ensureDirectoryPath(
        config.DISCODEX_BOT_WORKSPACE,
        "DISCODEX_BOT_WORKSPACE",
    );
    const managedWorkspaceRoot = ensureDirectoryPath(
        config.DISCODEX_WORKSPACE_ROOT,
        "DISCODEX_WORKSPACE_ROOT",
    );
    const botWorkspaceTempRoot = ensureDirectoryPath(
        path.join(botWorkspaceRoot, ".tmp"),
        "DISCODEX_BOT_WORKSPACE temp root",
    );
    const runtimeConfig: AppConfig = {
        ...config,
        DISCODEX_BOT_WORKSPACE: botWorkspaceRoot,
        DISCODEX_WORKSPACE_ROOT: managedWorkspaceRoot,
    };

    const logger = createAppLogger({
        level: runtimeConfig.LOG_LEVEL,
        logDir: runtimeConfig.LOG_DIR,
        serviceName: "discodex-bot",
    });

    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
        ],
        partials: [Partials.Channel],
    });

    const stateStore = new BotStateStore(config.DISCODEX_STATE_DB_PATH);
    const queueByThread = createKeyedQueueRunner(logger);
    const codexProfileRuntime = createCodexProfileRuntime(config);
    const workspaceRuntime = createManagedWorkspaceRuntime(
        runtimeConfig.DISCODEX_WORKSPACE_ROOT,
    );
    const unauthorizedNoticeCooldown = new Map<string, number>();
    const activeAuthLoginProfiles = new Set<string>();

    async function getGuildPolicy(guildId: string): Promise<UserGroupPolicy> {
        const policy = await stateStore.getUserGroupPolicy(guildId);
        if (policy) return policy;
        return stateStore.upsertUserGroupPolicy({
            guildId,
            updatedBy: "system",
            ...DEFAULT_USER_POLICY,
        });
    }

    async function checkCapability(args: CapabilityCheckArgs) {
        const policy = await getGuildPolicy(args.guild.id);
        const decision = resolveAccessDecision({
            capability: args.capability,
            member: args.member,
            guildOwnerId: args.guild.ownerId,
            installation: args.installation,
            policy,
        });

        if (!decision.allowed || args.auditAllow) {
            await stateStore.appendAccessAuditLog({
                guildId: args.guild.id,
                actorId: args.actorId,
                capability: args.capability,
                allowed: decision.allowed,
                source: decision.source,
                context: args.context,
            });
        }

        return decision;
    }

    async function sendUnauthorizedThreadNotice(args: {
        message: Message<true>;
        reason: string;
        capability: CapabilityKey;
    }) {
        const key = `${args.message.channelId}:${args.message.author.id}:${args.capability}`;
        const now = Date.now();
        const last = unauthorizedNoticeCooldown.get(key) ?? 0;
        if (now - last < config.DISCORD_UNAUTHORIZED_NOTICE_COOLDOWN_MS) {
            return;
        }
        unauthorizedNoticeCooldown.set(key, now);

        const embed = warningEmbed(
            "Permission Denied",
            `You do not have the \`${args.capability}\` capability: ${args.reason}`,
        );
        embed.addFields({
            name: "What to Try",
            value: "Contact a server admin if you believe this is incorrect.",
            inline: false,
        });
        const reply = await args.message.reply({ embeds: [embed] });

        setTimeout(() => {
            reply.delete().catch(() => undefined);
        }, config.DISCORD_UNAUTHORIZED_NOTICE_DELETE_MS);
    }

    async function resolveProjectFromThreadChannel(
        guildId: string,
        channel: AnyThreadChannel,
    ) {
        if (!channel.parentId) return undefined;
        const project = await stateStore.getProjectByChannelId(
            channel.parentId,
        );
        if (!project || project.guildId !== guildId) return undefined;

        const ownerId = channel.ownerId ?? client.user?.id ?? "system";
        const projectThread = await stateStore.ensureProjectThread({
            discordThreadId: channel.id,
            guildId,
            projectId: project.id,
            parentChannelId: channel.parentId,
            createdBy: ownerId,
        });

        return { project, projectThread };
    }

    async function registerCommands() {
        if (!client.application) {
            throw new Error("Discord application is not available");
        }

        const commands = buildApplicationCommands();
        await client.application.commands.set(commands);
        logger.info("Registered slash commands", {
            count: commands.length,
        });
    }

    const managerController = createManagerController({
        getCodexForProfile: (profileId) =>
            codexProfileRuntime.getCodexClient(profileId),
        getProfileIdForDiscordUser: (discordUserId) =>
            codexProfileRuntime.resolveProfileId(discordUserId),
        config: runtimeConfig,
        logger,
        stateStore,
        workspaceRuntime,
        checkCapability,
        getGuildPolicy,
    });

    const handleAuthCommand = createAuthCommandHandler({
        stateStore,
        codexProfileRuntime,
        runtimeConfig,
        checkCapability,
        activeAuthLoginProfiles,
    });

    const handleThreadCommand = createThreadCommandHandler({
        runtimeConfig,
        stateStore,
        workspaceRuntime,
        checkCapability,
        resolveProjectFromThreadChannel,
    });

    const runJobProcessor = createRunJobProcessor({
        client,
        stateStore,
        codexProfileRuntime,
        runtimeConfig,
        workspaceRuntime,
        botWorkspaceTempRoot,
        logger,
        resolveProjectFromThreadChannel,
    });

    async function handleSlashCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        switch (interaction.commandName) {
            case "init":
                await managerController.handleInitCommand(interaction);
                break;
            case "thread":
                await handleThreadCommand(interaction);
                break;
            case "manager":
                await managerController.handleManagerCommand(interaction);
                break;
            case "auth":
                await handleAuthCommand(interaction);
                break;
            case "access":
                await managerController.handleAccessCommand(interaction);
                break;
            default:
                await interaction.reply({
                    embeds: [warningEmbed("Unknown Command", `Unsupported command: \`${interaction.commandName}\``)],
                    flags: ["Ephemeral"],
                });
        }
    }

    async function handleProjectThreadMessage(
        message: Message<true>,
        installation: GuildInstallation,
    ) {
        if (!message.channel.isThread()) return;

        const context = await resolveProjectFromThreadChannel(
            message.guildId,
            message.channel,
        );
        if (!context) return;

        const permission = await checkCapability({
            guild: message.guild,
            installation,
            member: message.member,
            actorId: message.author.id,
            capability: "thread_chat",
            context: `thread_message:${message.channel.id}`,
        });
        if (!permission.allowed) {
            await sendUnauthorizedThreadNotice({
                message,
                reason: permission.reason,
                capability: "thread_chat",
            });
            return;
        }

        if (context.project.status !== "active") {
            const embed = infoEmbed(
                "Project Archived",
                "This project is archived. The thread is read-only.",
            );
            await message.reply({ embeds: [embed] });
            return;
        }

        if (context.projectThread.status === "paused") {
            const embed = warningEmbed(
                "Thread Paused",
                "This thread is paused. Use `/thread resume` to continue.",
            );
            await message.reply({ embeds: [embed] });
            return;
        }

        if (context.projectThread.status === "archived") {
            const embed = infoEmbed(
                "Thread Archived",
                "This thread is archived and cannot accept new Discodex runs.",
            );
            await message.reply({ embeds: [embed] });
            return;
        }

        if (!message.content.trim() && message.attachments.size === 0) {
            return;
        }

        await stateStore.touchProjectThread(message.channel.id, Date.now());

        const runJob = await stateStore.addOrUpdateRunJob({
            guildId: message.guildId,
            channelId: message.channelId,
            discordThreadId: message.channel.id,
            messageId: message.id,
            authorId: message.author.id,
        });

        if (runJob.status === "done") return;

        await queueByThread(message.channel.id, async () => {
            await runJobProcessor.processQueuedRunJob(message.id);
        });
    }

    async function recoverPendingJobs() {
        const jobs = await runJobProcessor.recoverPendingJobs();

        for (const runJob of jobs) {
            await queueByThread(runJob.discordThreadId, async () => {
                await runJobProcessor.processQueuedRunJob(runJob.messageId);
            });
        }
    }

    registerBotEventHandlers({
        client,
        logger,
        stateStore,
        managerController,
        handleSlashCommand,
        handleProjectThreadMessage,
        registerCommands,
        recoverPendingJobs,
    });

    client.login(runtimeConfig.DISCORD_TOKEN).catch((error) => {
        logger.error("Discord login failed", { error: formatError(error) });
        process.exit(1);
    });
}
