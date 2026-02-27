import {
    type Codex,
    type Input,
    type Thread,
    type ThreadEvent,
    type Usage,
    type UserInput,
} from "@openai/codex-sdk";
import {
    AttachmentBuilder,
    Client,
    GatewayIntentBits,
    Message,
    Partials,
    PermissionFlagsBits,
    type AnyThreadChannel,
    type ChatInputCommandInteraction,
} from "discord.js";
import path from "node:path";
import { DEFAULT_USER_POLICY, type CapabilityKey } from "../access-policy.js";
import {
    createCodexProfileRuntime,
    type CodexProfileRuntime,
} from "../codex-home.js";
import {
    isApprovalMode,
    isModelReasoningEffort,
    isSandboxMode,
    isWebSearchMode,
} from "../codex-options.js";
import type { AppConfig } from "../config.js";
import { createAppLogger } from "../logger.js";
import {
    BotStateStore,
    type GuildInstallation,
    type Project,
    type ProjectThread,
    type SetThreadSettingsInput,
    type ThreadSettings,
    type UserGroupPolicy,
} from "../storage/state.js";
import { resolveAccessDecision } from "./access-control.js";
import {
    buildInputWithAttachments,
    downloadMessageAttachments,
    type SourceAttachment,
} from "./attachments.js";
import {
    assertAbsoluteDirectoryPath,
    createRunProgressState,
    createThrottledStatusUpdater,
    ensureDirectoryPath,
    formatError,
    getFailureReply,
    parseWorkspaceOverrideInput,
    renderRunProgressLogFile,
    renderRunProgressMessage,
    renderThreadSettings,
    resolveThreadOptions,
    truncateForDiscord,
    updateRunProgressState,
    waitMs,
} from "./bot-helpers.js";
import {
    createManagerController,
    type CapabilityCheckArgs,
} from "./bot-manager.js";
import { buildApplicationCommands } from "./commands.js";
import { chunkText, createKeyedQueueRunner } from "./utils.js";

export function resolveRunJobProfileId(
    runtime: Pick<CodexProfileRuntime, "resolveProfileId">,
    authorId: string,
) {
    return runtime.resolveProfileId(authorId);
}

export function startBot(config: AppConfig) {
    const botWorkspaceRoot = ensureDirectoryPath(
        config.DISCODEX_BOT_WORKSPACE,
        "DISCODEX_BOT_WORKSPACE",
    );
    const botWorkspaceTempRoot = ensureDirectoryPath(
        path.join(botWorkspaceRoot, ".tmp"),
        "DISCODEX_BOT_WORKSPACE temp root",
    );
    const runtimeConfig: AppConfig = {
        ...config,
        DISCODEX_BOT_WORKSPACE: botWorkspaceRoot,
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
    const unauthorizedNoticeCooldown = new Map<string, number>();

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

        const reply = await args.message.reply(
            truncateForDiscord(
                `No bot permission for \`${args.capability}\`: ${args.reason}`,
                300,
            ),
        );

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

    function mergeAdditionalDirectories(
        base: string[] | undefined,
        extra: string[] | undefined,
    ) {
        const merged = new Set<string>();
        for (const value of base ?? []) {
            const normalized = value.trim();
            if (normalized) {
                merged.add(path.resolve(normalized));
            }
        }
        for (const value of extra ?? []) {
            const normalized = value.trim();
            if (normalized) {
                merged.add(path.resolve(normalized));
            }
        }
        return merged.size > 0 ? Array.from(merged) : undefined;
    }

    function prependMetadataToInput(metadata: string, input: Input): Input {
        const metadataText = metadata.trim();
        if (!metadataText) {
            return input;
        }

        if (typeof input === "string") {
            const text = input.trim();
            return text ? `${metadataText}\n\n${text}` : metadataText;
        }

        const media: UserInput[] = [];
        const textSections: string[] = [metadataText];
        for (const item of input) {
            if (item.type === "text") {
                const text = item.text.trim();
                if (text) {
                    textSections.push(text);
                }
                continue;
            }
            media.push(item);
        }

        const mergedText = textSections.join("\n\n").trim();
        if (media.length === 0) {
            return mergedText;
        }
        if (!mergedText) {
            return media;
        }
        return [{ type: "text", text: mergedText }, ...media];
    }

    async function runCodexInProjectThread(args: {
        codexClient: Codex;
        project: Project;
        projectThread: ProjectThread;
        input: Input;
        settings: ThreadSettings;
        additionalDirectories?: string[];
        onEvent?: (event: ThreadEvent) => void;
    }) {
        const resolved = resolveThreadOptions({
            config,
            project: args.project,
            settings: args.settings,
        });
        const threadOptions = { ...resolved.threadOptions };
        const mergedAdditionalDirectories = mergeAdditionalDirectories(
            threadOptions.additionalDirectories,
            args.additionalDirectories,
        );
        if (mergedAdditionalDirectories) {
            threadOptions.additionalDirectories = mergedAdditionalDirectories;
        } else {
            delete threadOptions.additionalDirectories;
        }

        let codexThread: Thread;
        if (args.projectThread.codexThreadId) {
            codexThread = args.codexClient.resumeThread(
                args.projectThread.codexThreadId,
                threadOptions,
            );
        } else {
            codexThread = args.codexClient.startThread(threadOptions);
        }

        const streamedTurn = await codexThread.runStreamed(args.input);
        const agentMessages = new Map<string, string>();
        let usage: Usage | null = null;

        for await (const event of streamedTurn.events) {
            args.onEvent?.(event);

            if (
                (event.type === "item.started" ||
                    event.type === "item.updated" ||
                    event.type === "item.completed") &&
                event.item.type === "agent_message"
            ) {
                const text = event.item.text.trim();
                if (text) {
                    agentMessages.set(event.item.id, text);
                }
            } else if (event.type === "turn.completed") {
                usage = event.usage;
            } else if (event.type === "turn.failed") {
                throw new Error(event.error.message);
            } else if (event.type === "error") {
                throw new Error(event.message);
            }
        }

        if (
            codexThread.id &&
            codexThread.id !== args.projectThread.codexThreadId
        ) {
            await stateStore.setProjectThreadCodexThreadId(
                args.projectThread.discordThreadId,
                codexThread.id,
            );
        }

        const finalResponse =
            Array.from(agentMessages.values())
                .map((text) => text.trim())
                .filter((text) => text.length > 0)
                .join("\n\n") || "Discodex has no output";

        return {
            finalResponse,
            usage,
        };
    }

    async function processQueuedRunJob(messageId: string) {
        const runJob = await stateStore.getRunJobByMessageId(messageId);
        if (!runJob) return;
        if (runJob.status === "done") return;

        const channel = await client.channels.fetch(runJob.channelId);
        if (!channel || !channel.isThread()) {
            await stateStore.markRunJobFailed(
                messageId,
                "Thread channel not found",
            );
            return;
        }

        const threadChannel = channel;
        await stateStore.markRunJobProcessing(messageId);

        let cleanupDownloadedFiles: (() => Promise<void>) | undefined;
        const responseMessageIds: string[] = [];
        const progressState = createRunProgressState();
        let progressUpdater:
            | ReturnType<typeof createThrottledStatusUpdater>
            | undefined;

        try {
            const sourceMessage = await threadChannel.messages.fetch(
                runJob.messageId,
            );
            if (sourceMessage.author.bot) {
                await stateStore.markRunJobDone(messageId, []);
                return;
            }

            const context = await resolveProjectFromThreadChannel(
                runJob.guildId,
                threadChannel,
            );
            if (!context) {
                throw new Error(
                    "Thread does not belong to an active project forum channel",
                );
            }

            if (context.project.status !== "active") {
                throw new Error("Project is archived");
            }

            if (context.projectThread.status === "paused") {
                throw new Error(
                    "Thread is paused. Use /thread resume to continue.",
                );
            }

            if (context.projectThread.status === "archived") {
                throw new Error("Thread is archived and cannot be processed.");
            }

            const settings = await stateStore.getThreadSettings(
                threadChannel.id,
            );
            if (!settings) {
                throw new Error("Thread settings not found");
            }

            const attachments: SourceAttachment[] = Array.from(
                sourceMessage.attachments.values(),
            ).map((attachment) => ({
                id: attachment.id,
                url: attachment.url,
                name: attachment.name,
                contentType: attachment.contentType,
                size: attachment.size,
            }));

            const downloadedAttachments = await downloadMessageAttachments({
                messageId: sourceMessage.id,
                attachments,
                tempRootDir: botWorkspaceTempRoot,
                logger,
            });
            cleanupDownloadedFiles = downloadedAttachments.cleanup;

            const inputBody = buildInputWithAttachments(
                sourceMessage.content,
                downloadedAttachments.items,
            );

            if (!inputBody) {
                await stateStore.markRunJobDone(messageId, []);
                return;
            }

            const fullInput = prependMetadataToInput(
                `Discord thread metadata: guild=${runJob.guildId}; channel=${runJob.channelId}; thread=${runJob.discordThreadId}; author=${sourceMessage.author.id}`,
                inputBody,
            );
            const attachmentDirectories = Array.from(
                new Set(
                    downloadedAttachments.items.map((item) =>
                        path.dirname(item.localPath),
                    ),
                ),
            );
            const profileId = resolveRunJobProfileId(
                codexProfileRuntime,
                runJob.authorId,
            );
            const codexClient =
                await codexProfileRuntime.getCodexClient(profileId);

            if (config.DISCORD_PROGRESS_UPDATES_ENABLED) {
                const progressMessage = await threadChannel.send(
                    renderRunProgressMessage({
                        state: progressState,
                        status: "running",
                        updateIntervalMs:
                            runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                    }),
                );
                responseMessageIds.push(progressMessage.id);
                progressUpdater = createThrottledStatusUpdater({
                    statusMessage: progressMessage,
                    minIntervalMs:
                        runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                    runJobMessageId: messageId,
                    logger,
                });
            }

            await threadChannel.sendTyping();
            const result = await runCodexInProjectThread({
                codexClient,
                project: context.project,
                projectThread: context.projectThread,
                input: fullInput,
                settings,
                additionalDirectories: attachmentDirectories,
                onEvent: (event) => {
                    if (!progressUpdater) return;
                    updateRunProgressState(
                        progressState,
                        event,
                        runtimeConfig.DISCORD_PROGRESS_MAX_RECENT_EVENTS,
                    );
                    progressUpdater.update(
                        renderRunProgressMessage({
                            state: progressState,
                            status: "running",
                            updateIntervalMs:
                                runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                        }),
                    );
                },
            });

            progressState.usage = result.usage;
            if (progressUpdater) {
                const completedContent = renderRunProgressMessage({
                    state: progressState,
                    status: "completed",
                    updateIntervalMs:
                        runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                });
                await progressUpdater.flushNow(completedContent);
                const logFile = new AttachmentBuilder(
                    Buffer.from(
                        renderRunProgressLogFile({
                            state: progressState,
                            status: "completed",
                            runJobMessageId: messageId,
                        }),
                        "utf8",
                    ),
                    {
                        name: `discodex-run-${messageId}.md`,
                    },
                );
                await progressUpdater.statusMessage.edit({
                    content: completedContent,
                    attachments: [],
                    files: [logFile],
                });
            }

            const responseChunks = chunkText(
                result.finalResponse,
                runtimeConfig.REPLY_CHUNK_SIZE,
            );
            for (let index = 0; index < responseChunks.length; index += 1) {
                if (
                    index > 0 &&
                    runtimeConfig.DISCORD_REPLY_SEND_INTERVAL_MS > 0
                ) {
                    await waitMs(runtimeConfig.DISCORD_REPLY_SEND_INTERVAL_MS);
                }

                const chunk = responseChunks[index];
                const sent = await threadChannel.send(chunk);
                responseMessageIds.push(sent.id);
            }

            await stateStore.markRunJobDone(messageId, responseMessageIds);
            await stateStore.touchProjectThread(
                runJob.discordThreadId,
                Date.now(),
            );
        } catch (error) {
            const reason = formatError(error);
            progressState.lastError = reason;
            if (progressUpdater) {
                const failedContent = renderRunProgressMessage({
                    state: progressState,
                    status: "failed",
                    updateIntervalMs:
                        runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                });
                await progressUpdater.flushNow(failedContent);
                const logFile = new AttachmentBuilder(
                    Buffer.from(
                        renderRunProgressLogFile({
                            state: progressState,
                            status: "failed",
                            runJobMessageId: messageId,
                        }),
                        "utf8",
                    ),
                    {
                        name: `discodex-run-${messageId}.md`,
                    },
                );
                await progressUpdater.statusMessage.edit({
                    content: failedContent,
                    attachments: [],
                    files: [logFile],
                });
            }
            logger.error("Failed to process run job", {
                messageId,
                error: reason,
            });
            await stateStore.markRunJobFailed(messageId, reason);
            const failureMessage = await threadChannel.send(
                getFailureReply(reason),
            );
            responseMessageIds.push(failureMessage.id);
        } finally {
            if (cleanupDownloadedFiles) {
                try {
                    await cleanupDownloadedFiles();
                } catch (error) {
                    logger.warn("Failed to cleanup attachment temp files", {
                        messageId,
                        error: formatError(error),
                    });
                }
            }
        }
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
        checkCapability,
        getGuildPolicy,
    });

    async function handleThreadCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        if (
            !interaction.inGuild() ||
            !interaction.guildId ||
            !interaction.guild
        ) {
            await interaction.reply({
                content: "This command can only be used in guild threads.",
                ephemeral: true,
            });
            return;
        }

        const installation = await stateStore.getGuildInstallation(
            interaction.guildId,
        );
        if (!installation) {
            await interaction.reply({
                content: "Guild is not initialized. Run /init first.",
                ephemeral: true,
            });
            return;
        }

        const channel = interaction.channel;
        if (!channel || !channel.isThread()) {
            await interaction.reply({
                content: "Use this command inside a project thread.",
                ephemeral: true,
            });
            return;
        }

        const resolved = await resolveProjectFromThreadChannel(
            interaction.guildId,
            channel,
        );
        if (!resolved) {
            await interaction.reply({
                content:
                    "This thread is not under a managed Discodex project forum channel.",
                ephemeral: true,
            });
            return;
        }

        const member = await interaction.guild.members
            .fetch(interaction.user.id)
            .catch(() => null);

        const subcommand = interaction.options.getSubcommand();
        const group = interaction.options.getSubcommandGroup(false);

        const requiredCapability: CapabilityKey | null =
            group === "settings" && subcommand === "view"
                ? "thread_settings_view"
                : group === "settings" && subcommand === "set"
                  ? "thread_settings_set"
                  : subcommand === "pause" || subcommand === "resume"
                    ? "thread_pause_resume"
                    : subcommand === "reset_context"
                      ? "thread_reset_context"
                      : null;

        if (!requiredCapability) {
            await interaction.reply({
                content: `Unsupported /thread subcommand: ${subcommand}`,
                ephemeral: true,
            });
            return;
        }

        const decision = await checkCapability({
            guild: interaction.guild,
            installation,
            member,
            actorId: interaction.user.id,
            capability: requiredCapability,
            context: `thread_command:${subcommand}`,
            auditAllow: true,
        });
        if (!decision.allowed) {
            await interaction.reply({
                content: `No bot permission for \`${requiredCapability}\`: ${decision.reason}`,
                ephemeral: true,
            });
            return;
        }

        if (group === "settings" && subcommand === "view") {
            const settings = await stateStore.getThreadSettings(channel.id);
            if (!settings) {
                await interaction.reply({
                    content: "Thread settings were not found.",
                    ephemeral: true,
                });
                return;
            }

            await interaction.reply({
                content: truncateForDiscord(
                    renderThreadSettings(
                        settings,
                        resolved.project,
                        runtimeConfig,
                    ),
                ),
                ephemeral: true,
            });
            return;
        }

        if (group === "settings" && subcommand === "set") {
            const model = interaction.options.getString("model", false);
            const rawReasoningEffort = interaction.options.getString(
                "reasoning_effort",
                false,
            );
            const rawApprovalPolicy = interaction.options.getString(
                "approval_policy",
                false,
            );
            const rawSandboxMode = interaction.options.getString(
                "sandbox_mode",
                false,
            );
            const rawWebSearchMode = interaction.options.getString(
                "web_search_mode",
                false,
            );
            const networkAccessEnabled = interaction.options.getBoolean(
                "network_access_enabled",
                false,
            );
            const workspaceOverrideRaw = interaction.options.getString(
                "workspace_override_path",
                false,
            );
            const workspaceOverridePath =
                parseWorkspaceOverrideInput(workspaceOverrideRaw);

            const hasAnyInput =
                typeof model === "string" ||
                typeof rawReasoningEffort === "string" ||
                typeof rawApprovalPolicy === "string" ||
                typeof rawSandboxMode === "string" ||
                typeof rawWebSearchMode === "string" ||
                typeof networkAccessEnabled === "boolean" ||
                workspaceOverridePath !== undefined;

            if (!hasAnyInput) {
                await interaction.reply({
                    content: "Provide at least one setting field to update.",
                    ephemeral: true,
                });
                return;
            }

            if (workspaceOverridePath && workspaceOverridePath !== null) {
                try {
                    assertAbsoluteDirectoryPath(workspaceOverridePath);
                } catch (error) {
                    await interaction.reply({
                        content: `Invalid workspace_override_path: ${formatError(error)}`,
                        ephemeral: true,
                    });
                    return;
                }
            }

            const input: SetThreadSettingsInput = {
                discordThreadId: channel.id,
                updatedBy: interaction.user.id,
            };

            if (typeof model === "string") input.model = model;
            if (typeof rawReasoningEffort === "string") {
                if (!isModelReasoningEffort(rawReasoningEffort)) {
                    await interaction.reply({
                        content: `Invalid reasoning_effort: ${rawReasoningEffort}`,
                        ephemeral: true,
                    });
                    return;
                }
                input.reasoningEffort = rawReasoningEffort;
            }
            if (typeof rawApprovalPolicy === "string") {
                if (!isApprovalMode(rawApprovalPolicy)) {
                    await interaction.reply({
                        content: `Invalid approval_policy: ${rawApprovalPolicy}`,
                        ephemeral: true,
                    });
                    return;
                }
                input.approvalPolicy = rawApprovalPolicy;
            }
            if (typeof rawSandboxMode === "string") {
                if (!isSandboxMode(rawSandboxMode)) {
                    await interaction.reply({
                        content: `Invalid sandbox_mode: ${rawSandboxMode}`,
                        ephemeral: true,
                    });
                    return;
                }
                input.sandboxMode = rawSandboxMode;
            }
            if (typeof rawWebSearchMode === "string") {
                if (!isWebSearchMode(rawWebSearchMode)) {
                    await interaction.reply({
                        content: `Invalid web_search_mode: ${rawWebSearchMode}`,
                        ephemeral: true,
                    });
                    return;
                }
                input.webSearchMode = rawWebSearchMode;
            }
            if (typeof networkAccessEnabled === "boolean") {
                input.networkAccessEnabled = networkAccessEnabled;
            }
            if (workspaceOverridePath !== undefined) {
                input.workspaceOverridePath = workspaceOverridePath;
            }

            const settings = await stateStore.setThreadSettings(input);
            await interaction.reply({
                content: truncateForDiscord(
                    `Thread settings updated.\n\n${renderThreadSettings(
                        settings,
                        resolved.project,
                        runtimeConfig,
                    )}`,
                ),
                ephemeral: true,
            });
            return;
        }

        if (subcommand === "pause") {
            await stateStore.setProjectThreadStatus(channel.id, "paused");
            await interaction.reply({
                content:
                    "Thread paused. New messages will not trigger Discodex until `/thread resume`.",
                ephemeral: true,
            });
            return;
        }

        if (subcommand === "resume") {
            await stateStore.setProjectThreadStatus(channel.id, "active");
            await interaction.reply({
                content: "Thread resumed.",
                ephemeral: true,
            });
            return;
        }

        if (subcommand === "reset_context") {
            await stateStore.setProjectThreadCodexThreadId(channel.id, null);
            await interaction.reply({
                content:
                    "Thread Discodex context reset. Next message starts a new Discodex thread.",
                ephemeral: true,
            });
            return;
        }
    }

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
            case "access":
                await managerController.handleAccessCommand(interaction);
                break;
            default:
                await interaction.reply({
                    content: `Unsupported command: ${interaction.commandName}`,
                    ephemeral: true,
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
            await message.reply(
                "Project is archived. This thread is read-only.",
            );
            return;
        }

        if (context.projectThread.status === "paused") {
            await message.reply(
                "Thread is paused. Use `/thread resume` to continue.",
            );
            return;
        }

        if (context.projectThread.status === "archived") {
            await message.reply(
                "Thread is archived and cannot accept new Discodex runs.",
            );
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
            await processQueuedRunJob(message.id);
        });
    }

    async function recoverPendingJobs() {
        await stateStore.recoverStaleProcessingJobs(
            runtimeConfig.PROCESSING_STALE_MS,
        );
        await stateStore.expireManagerActions();

        const jobs = await stateStore.listRunJobsByStatuses(["pending"], {
            limit: 200,
        });

        for (const runJob of jobs) {
            await queueByThread(runJob.discordThreadId, async () => {
                await processQueuedRunJob(runJob.messageId);
            });
        }
    }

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
                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp({
                        content: `Error: ${truncateForDiscord(reason, 1200)}`,
                        ephemeral: true,
                    });
                } else {
                    await interaction.reply({
                        content: `Error: ${truncateForDiscord(reason, 1200)}`,
                        ephemeral: true,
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
                PermissionFlagsBits.CreatePrivateThreads;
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

    client.login(runtimeConfig.DISCORD_TOKEN).catch((error) => {
        logger.error("Discord login failed", { error: formatError(error) });
        process.exit(1);
    });
}
