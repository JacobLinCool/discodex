import type { Thread, ThreadOptions } from "@openai/codex-sdk";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type Guild,
    type GuildMember,
} from "discord.js";
import type { Logger } from "winston";
import {
    DEFAULT_USER_POLICY,
    type AccessDecision,
    type CapabilityKey,
} from "../access-policy.js";
import type { CodexProfileId } from "../codex-home.js";
import {
    isApprovalMode,
    isModelReasoningEffort,
    isSandboxMode,
    isWebSearchMode,
} from "../codex-options.js";
import type { AppConfig } from "../config.js";
import {
    BotStateStore,
    type GuildInstallation,
    type ManagerActionRecord,
    type Project,
    type UserGroupPolicy,
} from "../storage/state.js";
import type { ManagedWorkspaceRuntime } from "../workspace/managed-workspace.js";
import { isBotAdminPrincipal } from "./access-control.js";
import { createAccessCommandHandler } from "./bot-access-command.js";
import {
    asApprovalPolicy,
    asReasoningEffort,
    asSandboxMode,
    asWebSearchMode,
    buildManagerActionCustomId,
    buildManagerPrompt,
    formatError,
    formatRoleMention,
    getManagerPlanningFailureEmbed,
    isInteractionAdmin,
    parseManagerActionCustomId,
    slugifyProjectName,
    summarizeActions,
    truncateForDiscord,
} from "./bot-helpers.js";
import {
    errorEmbed,
    infoEmbed,
    successEmbed,
    warningEmbed,
} from "./embeds.js";
import { resolveGuildCommandContext } from "./interaction-context.js";
import {
    isMutatingAction,
    managerOutputSchema,
    parseManagerPlan,
    type ManagerAction,
    type ManagerPlan,
} from "./manager-schema.js";

// Centralized manager control-plane handlers and /access commands.
export type CapabilityCheckArgs = {
    guild: Guild;
    installation: GuildInstallation;
    member: GuildMember | null;
    actorId: string;
    capability: CapabilityKey;
    context: string;
    auditAllow?: boolean;
};

export type ManagerControllerDeps = {
    getCodexForProfile: (profileId: CodexProfileId) => Promise<{
        startThread: (options?: ThreadOptions) => Thread;
        resumeThread: (id: string, options?: ThreadOptions) => Thread;
    }>;
    getProfileIdForDiscordUser: (discordUserId?: string) => CodexProfileId;
    config: AppConfig;
    logger: Logger;
    stateStore: BotStateStore;
    workspaceRuntime: ManagedWorkspaceRuntime;
    checkCapability: (args: CapabilityCheckArgs) => Promise<AccessDecision>;
    getGuildPolicy: (guildId: string) => Promise<UserGroupPolicy>;
};

export function createManagerController(deps: ManagerControllerDeps) {
    async function ensureRoleByName(guild: Guild, roleName: string) {
        await guild.roles.fetch();
        const existing = guild.roles.cache.find(
            (role) => role.name === roleName,
        );
        if (existing) return existing.id;

        const created = await guild.roles.create({
            name: roleName,
            reason: "Discodex role bootstrap",
        });
        return created.id;
    }

    async function ensureInstallationForGuild(guild: Guild) {
        const existing = await deps.stateStore.getGuildInstallation(guild.id);
        if (existing) {
            const category = await guild.channels
                .fetch(existing.categoryId)
                .catch(() => null);
            const manager = await guild.channels
                .fetch(existing.managerChannelId)
                .catch(() => null);
            if (category && manager) {
                let adminRoleId = existing.adminRoleId;
                let userRoleId = existing.userRoleId;

                const adminRole = await guild.roles
                    .fetch(adminRoleId)
                    .catch(() => null);
                if (!adminRole) {
                    adminRoleId = await ensureRoleByName(
                        guild,
                        deps.config.DISCODEX_ADMIN_ROLE_NAME,
                    );
                }

                const userRole = await guild.roles
                    .fetch(userRoleId)
                    .catch(() => null);
                if (!userRole) {
                    userRoleId = await ensureRoleByName(
                        guild,
                        deps.config.DISCODEX_USER_ROLE_NAME,
                    );
                }

                let installation = existing;
                if (
                    adminRoleId !== existing.adminRoleId ||
                    userRoleId !== existing.userRoleId
                ) {
                    installation = await deps.stateStore.setGuildRoleMapping({
                        guildId: guild.id,
                        adminRoleId,
                        userRoleId,
                    });
                }

                await deps.stateStore.upsertUserGroupPolicy({
                    guildId: guild.id,
                    updatedBy: guild.ownerId,
                });
                return installation;
            }
        }

        const adminRoleId = await ensureRoleByName(
            guild,
            deps.config.DISCODEX_ADMIN_ROLE_NAME,
        );
        const userRoleId = await ensureRoleByName(
            guild,
            deps.config.DISCODEX_USER_ROLE_NAME,
        );

        const category = await guild.channels.create({
            name: deps.config.DISCODEX_CATEGORY_NAME,
            type: ChannelType.GuildCategory,
            reason: "Discodex init category",
        });

        const managerChannel = await guild.channels.create({
            name: deps.config.DISCODEX_MANAGER_CHANNEL_NAME,
            type: ChannelType.GuildText,
            parent: category.id,
            reason: "Discodex init manager channel",
        });

        const installation = await deps.stateStore.upsertGuildInstallation({
            guildId: guild.id,
            categoryId: category.id,
            managerChannelId: managerChannel.id,
            adminRoleId,
            userRoleId,
        });

        await deps.stateStore.upsertUserGroupPolicy({
            guildId: guild.id,
            updatedBy: guild.ownerId,
            ...DEFAULT_USER_POLICY,
        });

        const welcomeEmbed = infoEmbed(
            "Discodex Manager Initialized",
            "This channel is the manager control plane for Discodex. Send natural-language requests here to manage projects and worktrees.",
        );
        welcomeEmbed.addFields(
            {
                name: "Admin Role",
                value: formatRoleMention(adminRoleId),
                inline: true,
            },
            {
                name: "User Role",
                value: formatRoleMention(userRoleId),
                inline: true,
            },
            {
                name: "Default Policy",
                value: "thread_chat: on, thread_settings_view: on, auth_manage_self: on, all others: off",
                inline: false,
            },
            {
                name: "Getting Started",
                value: [
                    "Try asking:",
                    '- "create a project named API with a new git repository"',
                    '- "create a project by cloning https://github.com/org/repo.git"',
                    '- "create worktree feature-x on branch feat/feature-x"',
                    '- "list projects"',
                    "",
                    "Mutating actions require confirmation buttons.",
                ].join("\n"),
                inline: false,
            },
        );
        await managerChannel.send({ embeds: [welcomeEmbed] });

        return installation;
    }

    async function runManagerPlan(
        message: import("discord.js").Message<true>,
        installation: GuildInstallation,
    ) {
        const profileId = deps.getProfileIdForDiscordUser(message.author.id);
        const codex = await deps.getCodexForProfile(profileId);
        const member = message.member;
        const isAdmin = isBotAdminPrincipal(
            member,
            message.guild.ownerId,
            installation.adminRoleId,
        );
        const projects = await deps.stateStore.listProjectsByGuild(
            message.guildId,
            {
                includeArchived: true,
            },
        );

        const threadOptions: ThreadOptions = {
            workingDirectory: deps.config.DISCODEX_BOT_WORKSPACE,
            skipGitRepoCheck: true,
            model: deps.config.DEFAULT_MODEL,
            modelReasoningEffort: asReasoningEffort(
                deps.config.DEFAULT_REASONING_EFFORT,
            ),
            approvalPolicy: asApprovalPolicy(
                deps.config.DEFAULT_APPROVAL_POLICY,
            ),
            sandboxMode: asSandboxMode(deps.config.DEFAULT_SANDBOX_MODE),
            webSearchMode: asWebSearchMode(deps.config.DEFAULT_WEB_SEARCH_MODE),
            networkAccessEnabled: deps.config.DEFAULT_NETWORK_ACCESS_ENABLED,
        };

        let managerThread: Thread;
        if (installation.managerCodexThreadId) {
            managerThread = codex.resumeThread(
                installation.managerCodexThreadId,
                threadOptions,
            );
        } else {
            managerThread = codex.startThread(threadOptions);
        }

        const prompt = buildManagerPrompt({
            guildName: message.guild.name,
            guildId: message.guild.id,
            requesterId: message.author.id,
            requesterDisplayName:
                member?.displayName ?? message.author.username,
            isAdmin,
            inputText: message.content,
            projects,
        });

        const turn = await managerThread.run(prompt, {
            outputSchema: managerOutputSchema,
        });

        if (
            managerThread.id &&
            managerThread.id !== installation.managerCodexThreadId
        ) {
            await deps.stateStore.setGuildManagerCodexThreadId(
                message.guildId,
                managerThread.id,
            );
        }

        const plan = parseManagerPlan(turn.finalResponse);
        return { plan, rawResponse: turn.finalResponse };
    }

    async function handleManagerMessage(
        message: import("discord.js").Message<true>,
        installation: GuildInstallation,
    ) {
        if (!message.content.trim()) return;

        const useDecision = await deps.checkCapability({
            guild: message.guild,
            installation,
            member: message.member,
            actorId: message.author.id,
            capability: "manager_use",
            context: "manager_channel_message",
        });
        if (!useDecision.allowed) {
            const embed = warningEmbed(
                "Permission Denied",
                `You do not have the \`manager_use\` capability: ${useDecision.reason}`,
            );
            embed.addFields({
                name: "What to Try",
                value: "Contact a server admin if you believe this is incorrect.",
                inline: false,
            });
            await message.reply({ embeds: [embed] });
            return;
        }

        const sendTyping = async () => {
            try {
                await message.channel.sendTyping();
            } catch (error) {
                deps.logger.warn("Manager typing indicator failed", {
                    guildId: message.guildId,
                    channelId: message.channelId,
                    messageId: message.id,
                    error: formatError(error),
                });
            }
        };
        await sendTyping();
        const typingHeartbeat = setInterval(() => {
            void sendTyping();
        }, 8_000);

        try {
            await deps.stateStore.expireManagerActions();

            let planResult: { plan: ManagerPlan; rawResponse: string };
            try {
                planResult = await runManagerPlan(message, installation);
            } catch (error) {
                const reason = formatError(error);
                deps.logger.error("Manager planning failed", {
                    guildId: message.guildId,
                    messageId: message.id,
                    error: reason,
                });
                await message.reply({
                    embeds: [getManagerPlanningFailureEmbed(error)],
                });
                return;
            }

            const { plan, rawResponse } = planResult;

            if (plan.kind === "reply") {
                const parts: string[] = [];
                if (plan.reply && plan.reply.trim()) {
                    parts.push(plan.reply.trim());
                }
                if (plan.clarification_question?.trim()) {
                    parts.push(
                        `Need clarification: ${plan.clarification_question.trim()}`,
                    );
                }
                if (parts.length === 0) {
                    parts.push("No actions proposed.");
                }

                await message.reply(truncateForDiscord(parts.join("\n\n")));

                if (installation.managerDebugEnabled) {
                    await message.reply(
                        `Debug schema payload:\n\`\`\`json\n${truncateForDiscord(rawResponse, 1600)}\n\`\`\``,
                    );
                }
                return;
            }

            if (plan.actions.length === 0) {
                await message.reply("No actionable items were generated.");
                return;
            }

            const containsMutation = plan.actions.some((action) =>
                isMutatingAction(action),
            );
            if (containsMutation) {
                const mutateDecision = await deps.checkCapability({
                    guild: message.guild,
                    installation,
                    member: message.member,
                    actorId: message.author.id,
                    capability: "manager_mutate",
                    context: "manager_channel_mutation_proposal",
                });
                if (!mutateDecision.allowed) {
                    const embed = warningEmbed(
                        "Permission Denied",
                        `You do not have the \`manager_mutate\` capability: ${mutateDecision.reason}`,
                    );
                    embed.addFields({
                        name: "What to Try",
                        value: "Contact a server admin to grant mutation permissions.",
                        inline: false,
                    });
                    await message.reply({ embeds: [embed] });
                    return;
                }
            }

            const requiresConfirmation =
                plan.requires_confirmation || containsMutation;
            if (!requiresConfirmation) {
                await message.reply(
                    `Proposed actions (no confirmation required):\n${summarizeActions(plan.actions)}`,
                );
                return;
            }

            const managerAction = await deps.stateStore.createManagerAction({
                guildId: message.guildId,
                requestedBy: message.author.id,
                requestMessageId: message.id,
                planJson: JSON.stringify(plan),
                expiresAt: Date.now() + deps.config.MANAGER_ACTION_EXPIRES_MS,
            });

            const actionCount = plan.actions.length;
            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(
                        buildManagerActionCustomId("confirm", managerAction.id),
                    )
                    .setLabel(
                        `Execute ${actionCount} Action${actionCount !== 1 ? "s" : ""}`,
                    )
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(
                        buildManagerActionCustomId("cancel", managerAction.id),
                    )
                    .setLabel("Discard")
                    .setStyle(ButtonStyle.Danger),
            );

            const expiresInMinutes = Math.round(
                deps.config.MANAGER_ACTION_EXPIRES_MS / 60_000,
            );
            const proposalEmbed = infoEmbed(
                "Proposed Actions",
                `${actionCount} action${actionCount !== 1 ? "s" : ""} require confirmation`,
            );
            proposalEmbed.addFields({
                name: "Actions",
                value: truncateForDiscord(summarizeActions(plan.actions), 1024),
                inline: false,
            });
            proposalEmbed.setFooter({
                text: `Action ID: ${managerAction.id} | Expires in ${expiresInMinutes} minutes`,
            });

            const confirmation = await message.reply({
                embeds: [proposalEmbed],
                components: [row],
            });
            await deps.stateStore.setManagerActionConfirmationMessageId(
                managerAction.id,
                confirmation.id,
            );

            if (installation.managerDebugEnabled) {
                await message.reply(
                    `Debug schema payload:\n\`\`\`json\n${truncateForDiscord(rawResponse, 1600)}\n\`\`\``,
                );
            }
        } finally {
            clearInterval(typingHeartbeat);
        }
    }

    async function resolveProjectForAction(
        guildId: string,
        action: ManagerAction,
    ): Promise<Project> {
        const channelId =
            "channel_id" in action && typeof action.channel_id === "string"
                ? action.channel_id
                : undefined;
        const projectName =
            "project_name" in action && typeof action.project_name === "string"
                ? action.project_name
                : undefined;

        if (channelId) {
            const byChannel =
                await deps.stateStore.getProjectByChannelId(channelId);
            if (byChannel && byChannel.guildId === guildId) {
                return byChannel;
            }
        }

        if (projectName) {
            const byName = await deps.stateStore.findProjectByGuildAndName(
                guildId,
                projectName,
            );
            if (byName) return byName;
        }

        throw new Error("target project not found for manager action");
    }

    function resolveRepositorySource(
        action: Extract<ManagerAction, { type: "create_project" }>,
    ) {
        if (action.repository_source === "init") {
            return {
                type: "init" as const,
            };
        }

        const cloneUrl = action.clone_url?.trim();
        if (!cloneUrl) {
            throw new Error(
                "clone_url is required when repository_source is clone",
            );
        }

        return {
            type: "clone" as const,
            source: cloneUrl,
            branch: action.clone_branch?.trim() || null,
        };
    }

    async function executeManagerActions(args: {
        guild: Guild;
        installation: GuildInstallation;
        record: ManagerActionRecord;
        actions: ManagerAction[];
    }) {
        const outputLines: string[] = [];

        for (const action of args.actions) {
            switch (action.type) {
                case "create_project": {
                    const channelName = slugifyProjectName(action.project_name);
                    const workspaceId =
                        await deps.workspaceRuntime.allocateWorkspaceId({
                            baseName: channelName,
                            isTaken: async (candidate) => {
                                const existing =
                                    await deps.stateStore.getProjectByWorkspaceId(
                                        candidate,
                                    );
                                return Boolean(existing);
                            },
                        });

                    try {
                        await deps.workspaceRuntime.createRepository({
                            workspaceId,
                            source: resolveRepositorySource(action),
                        });
                    } catch (error) {
                        await deps.workspaceRuntime
                            .removeWorkspace(workspaceId)
                            .catch(() => undefined);
                        throw error;
                    }

                    let createdChannelId: string | null = null;
                    try {
                        const created = await args.guild.channels.create({
                            name: channelName,
                            type: ChannelType.GuildForum,
                            parent: args.installation.categoryId,
                            reason: `Discodex manager action ${args.record.id}`,
                        });

                        createdChannelId = created.id;
                        if (created.type !== ChannelType.GuildForum) {
                            throw new Error(
                                "failed to create forum channel for project",
                            );
                        }

                        const project = await deps.stateStore.createProject({
                            guildId: args.guild.id,
                            channelId: created.id,
                            name: action.project_name,
                            slug: channelName,
                            workspaceId,
                            createdBy: args.record.requestedBy,
                        });

                        const projectWelcome = successEmbed(
                            `Welcome to ${project.name}`,
                            "This forum channel is managed by Discodex.",
                        );
                        projectWelcome.addFields(
                            {
                                name: "Getting Started",
                                value: "Create a new post to start a collaborative AI thread.",
                                inline: false,
                            },
                            {
                                name: "Thread Settings",
                                value: "Use `/thread settings set` to configure model, sandbox, etc.",
                                inline: false,
                            },
                            {
                                name: "Workspace",
                                value: `\`${project.workspaceId}\``,
                                inline: false,
                            },
                        );
                        await created.threads.create({
                            name: "Welcome",
                            message: {
                                embeds: [projectWelcome],
                            },
                        });

                        outputLines.push(
                            `Created project **${project.name}** in <#${project.channelId}> with workspace_id \`${project.workspaceId}\`.`,
                        );
                    } catch (error) {
                        if (createdChannelId) {
                            const channel = await args.guild.channels
                                .fetch(createdChannelId)
                                .catch(() => null);
                            await channel
                                ?.delete(
                                    `cleanup failed create_project action ${args.record.id}`,
                                )
                                .catch(() => undefined);
                        }

                        await deps.workspaceRuntime
                            .removeWorkspace(workspaceId)
                            .catch(() => undefined);
                        throw error;
                    }
                    break;
                }
                case "create_worktree": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    const createdWorktree =
                        await deps.workspaceRuntime.createWorktree({
                            workspaceId: project.workspaceId,
                            worktreeName: action.worktree_name,
                            branchName: action.branch_name,
                            startRef: action.start_ref ?? "HEAD",
                        });
                    outputLines.push(
                        `Created worktree \`${createdWorktree.name}\` for **${project.name}** on branch \`${createdWorktree.branch ?? action.branch_name}\`.`,
                    );
                    break;
                }
                case "list_worktrees": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    const worktrees = await deps.workspaceRuntime.listWorktrees(
                        project.workspaceId,
                    );
                    if (worktrees.length === 0) {
                        outputLines.push(
                            `No managed worktrees found for **${project.name}**.`,
                        );
                        break;
                    }

                    outputLines.push(
                        [
                            `Worktrees for **${project.name}**:`,
                            ...worktrees.map(
                                (worktree) =>
                                    `- ${worktree.name}; branch=${worktree.branch ?? "(detached)"}`,
                            ),
                        ].join("\n"),
                    );
                    break;
                }
                case "delete_worktree": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    await deps.workspaceRuntime.deleteWorktree({
                        workspaceId: project.workspaceId,
                        worktreeName: action.worktree_name,
                    });
                    outputLines.push(
                        `Deleted worktree \`${action.worktree_name}\` for **${project.name}**.`,
                    );
                    break;
                }
                case "rename_project": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    const channel = await args.guild.channels.fetch(
                        project.channelId,
                    );
                    if (!channel) {
                        throw new Error("project channel not found for rename");
                    }

                    const nextSlug = slugifyProjectName(action.new_name);
                    await channel.setName(
                        nextSlug,
                        `Discodex manager action ${args.record.id}`,
                    );
                    await deps.stateStore.renameProject(
                        project.id,
                        action.new_name,
                    );

                    outputLines.push(
                        `Renamed project <#${project.channelId}> to **${action.new_name}**.`,
                    );
                    break;
                }
                case "archive_project": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    await deps.stateStore.setProjectStatus(
                        project.id,
                        "archived",
                    );
                    outputLines.push(
                        `Archived project **${project.name}** (<#${project.channelId}>).`,
                    );
                    break;
                }
                case "restore_project": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    await deps.stateStore.setProjectStatus(
                        project.id,
                        "active",
                    );
                    outputLines.push(
                        `Restored project **${project.name}** (<#${project.channelId}>).`,
                    );
                    break;
                }
                case "list_projects": {
                    const projects = await deps.stateStore.listProjectsByGuild(
                        args.guild.id,
                        {
                            includeArchived: true,
                        },
                    );
                    if (projects.length === 0) {
                        outputLines.push("No projects found.");
                        break;
                    }
                    outputLines.push(
                        "Projects:\n" +
                            projects
                                .map(
                                    (project) =>
                                        `- ${project.name} (<#${project.channelId}>) status=${project.status} workspace_id=${project.workspaceId}`,
                                )
                                .join("\n"),
                    );
                    break;
                }
                case "set_project_defaults": {
                    const project = await resolveProjectForAction(
                        args.guild.id,
                        action,
                    );
                    const defaults = action.defaults;

                    if (
                        defaults.reasoning_effort &&
                        !isModelReasoningEffort(defaults.reasoning_effort)
                    ) {
                        throw new Error(
                            `invalid reasoning_effort: ${defaults.reasoning_effort}`,
                        );
                    }
                    if (
                        defaults.approval_policy &&
                        !isApprovalMode(defaults.approval_policy)
                    ) {
                        throw new Error(
                            `invalid approval_policy: ${defaults.approval_policy}`,
                        );
                    }
                    if (
                        defaults.sandbox_mode &&
                        !isSandboxMode(defaults.sandbox_mode)
                    ) {
                        throw new Error(
                            `invalid sandbox_mode: ${defaults.sandbox_mode}`,
                        );
                    }
                    if (
                        defaults.web_search_mode &&
                        !isWebSearchMode(defaults.web_search_mode)
                    ) {
                        throw new Error(
                            `invalid web_search_mode: ${defaults.web_search_mode}`,
                        );
                    }

                    await deps.stateStore.updateProjectDefaults(project.id, {
                        defaultModel: defaults.model,
                        defaultReasoningEffort: defaults.reasoning_effort,
                        defaultApprovalPolicy: defaults.approval_policy,
                        defaultSandboxMode: defaults.sandbox_mode,
                        defaultWebSearchMode: defaults.web_search_mode,
                        defaultNetworkAccessEnabled:
                            defaults.network_access_enabled,
                    });

                    outputLines.push(
                        `Updated defaults for **${project.name}** (<#${project.channelId}>).`,
                    );
                    break;
                }
                case "show_status": {
                    const projects = await deps.stateStore.listProjectsByGuild(
                        args.guild.id,
                        {
                            includeArchived: true,
                        },
                    );
                    const summary =
                        await deps.stateStore.getRunJobStatusSummary();
                    outputLines.push(
                        [
                            `Status for guild ${args.guild.name}:`,
                            `- projects total: ${projects.length}`,
                            `- active projects: ${projects.filter((project) => project.status === "active").length}`,
                            `- archived projects: ${projects.filter((project) => project.status === "archived").length}`,
                            `- jobs pending: ${summary.pending}`,
                            `- jobs processing: ${summary.processing}`,
                            `- jobs done: ${summary.done}`,
                            `- jobs failed: ${summary.failed}`,
                        ].join("\n"),
                    );
                    break;
                }
                default:
                    throw new Error(
                        `unsupported manager action: ${JSON.stringify(action)}`,
                    );
            }
        }

        return outputLines;
    }

    async function handleManagerActionButton(interaction: ButtonInteraction) {
        const parsed = parseManagerActionCustomId(interaction.customId);
        if (!parsed) return;
        if (
            !interaction.inGuild() ||
            !interaction.guildId ||
            !interaction.guild
        ) {
            await interaction.reply({
                embeds: [warningEmbed("Guild Required", "This action can only run in a guild.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        const installation = await deps.stateStore.getGuildInstallation(
            interaction.guildId,
        );
        if (!installation) {
            await interaction.reply({
                embeds: [warningEmbed("Not Initialized", "Guild is not initialized. Run `/init` first.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (interaction.channelId !== installation.managerChannelId) {
            await interaction.reply({
                embeds: [warningEmbed("Wrong Channel", "Manager action buttons can only be used in the manager channel.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        const managerAction = await deps.stateStore.getManagerActionById(
            parsed.id,
        );
        if (!managerAction) {
            await interaction.reply({
                embeds: [warningEmbed("Action Not Found", "Manager action record not found.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (managerAction.guildId !== interaction.guildId) {
            await interaction.reply({
                embeds: [warningEmbed("Wrong Guild", "This manager action belongs to another guild.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (managerAction.status !== "pending_confirmation") {
            await interaction.reply({
                embeds: [infoEmbed("Already Finalized", `This action has already been finalized with status: **${managerAction.status}**.`)],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (managerAction.expiresAt <= Date.now()) {
            await deps.stateStore.expireManagerActions();
            await interaction.reply({
                embeds: [warningEmbed("Action Expired", "This action has expired. Please submit a new request.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        const memberForDecision = await interaction.guild.members
            .fetch(interaction.user.id)
            .catch(() => null);
        if (parsed.decision === "cancel") {
            const cancelDecision = await deps.checkCapability({
                guild: interaction.guild,
                installation,
                member: memberForDecision,
                actorId: interaction.user.id,
                capability: "manager_mutate",
                context: "manager_action_cancel",
                auditAllow: true,
            });
            if (!cancelDecision.allowed) {
                const denyEmbed = warningEmbed(
                    "Permission Denied",
                    `You do not have the \`manager_mutate\` capability: ${cancelDecision.reason}`,
                );
                await interaction.reply({
                    embeds: [denyEmbed],
                    flags: ["Ephemeral"],
                });
                return;
            }
        }

        await interaction.deferUpdate();

        if (parsed.decision === "cancel") {
            await deps.stateStore.markManagerActionRejected(managerAction.id);
            const cancelledEmbed = warningEmbed(
                "Actions Discarded",
                "The proposed actions have been cancelled and will not be executed.",
            );
            cancelledEmbed.setFooter({
                text: `Action ID: ${managerAction.id}`,
            });
            await interaction.message.edit({
                content: "",
                embeds: [cancelledEmbed],
                components: [],
            });
            return;
        }

        const guild = interaction.guild;
        if (!guild) {
            await interaction.reply({
                embeds: [errorEmbed("Error", "Guild context is unavailable.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        const member = memberForDecision;

        let plan: ManagerPlan;
        try {
            plan = parseManagerPlan(managerAction.planJson);
        } catch {
            await deps.stateStore.markManagerActionFailed(
                managerAction.id,
                "invalid plan payload",
            );
            const invalidPlanEmbed = errorEmbed(
                "Actions Failed",
                "Invalid plan payload. The action could not be parsed.",
            );
            invalidPlanEmbed.setFooter({
                text: `Action ID: ${managerAction.id}`,
            });
            await interaction.message.edit({
                content: "",
                embeds: [invalidPlanEmbed],
                components: [],
            });
            return;
        }

        const actions = plan.actions;
        const requiredCapability: CapabilityKey = actions.some((action) =>
            isMutatingAction(action),
        )
            ? "manager_mutate"
            : "manager_use";
        const decision = await deps.checkCapability({
            guild,
            installation,
            member,
            actorId: interaction.user.id,
            capability: requiredCapability,
            context: "manager_action_button",
            auditAllow: true,
        });
        if (!decision.allowed) {
            const denyEmbed = warningEmbed(
                "Permission Denied",
                `You do not have the \`${requiredCapability}\` capability: ${decision.reason}`,
            );
            await interaction.followUp({
                embeds: [denyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        await deps.stateStore.markManagerActionConfirmed(managerAction.id);

        try {
            const lines = await executeManagerActions({
                guild: interaction.guild,
                installation,
                record: managerAction,
                actions,
            });
            await deps.stateStore.markManagerActionExecuted(managerAction.id);

            const executedEmbed = successEmbed("Actions Executed");
            executedEmbed.addFields({
                name: "Results",
                value: truncateForDiscord(lines.join("\n"), 1024),
                inline: false,
            });
            executedEmbed.setFooter({
                text: `Action ID: ${managerAction.id}`,
            });
            await interaction.message.edit({
                content: "",
                embeds: [executedEmbed],
                components: [],
            });
        } catch (error) {
            const reason = formatError(error);
            await deps.stateStore.markManagerActionFailed(
                managerAction.id,
                reason,
            );
            const failedEmbed = errorEmbed(
                "Actions Failed",
                truncateForDiscord(reason, 1024),
            );
            failedEmbed.setFooter({
                text: `Action ID: ${managerAction.id}`,
            });
            await interaction.message.edit({
                content: "",
                embeds: [failedEmbed],
                components: [],
            });
        }
    }

    async function handleInitCommand(interaction: ChatInputCommandInteraction) {
        if (!interaction.inGuild() || !interaction.guild) {
            await interaction.reply({
                embeds: [warningEmbed("Guild Required", "`/init` can only be used in a guild.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (!isInteractionAdmin(interaction)) {
            await interaction.reply({
                embeds: [warningEmbed("Permission Denied", "You need **Manage Server** or **Administrator** permission to run `/init`.")],
                flags: ["Ephemeral"],
            });
            return;
        }

        await interaction.deferReply({ ephemeral: true });

        const installation = await ensureInstallationForGuild(
            interaction.guild,
        );

        const initEmbed = successEmbed("Discodex Initialized");
        initEmbed.addFields(
            {
                name: "Category",
                value: `<#${installation.categoryId}>`,
                inline: true,
            },
            {
                name: "Manager Channel",
                value: `<#${installation.managerChannelId}>`,
                inline: true,
            },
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
        );
        await interaction.editReply({ embeds: [initEmbed] });
    }

    async function handleManagerCommand(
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
        const debugDecision = await deps.checkCapability({
            guild,
            installation,
            member,
            actorId: interaction.user.id,
            capability: "manager_debug_toggle",
            context: "manager_debug_command",
            auditAllow: true,
        });
        if (!debugDecision.allowed) {
            const denyEmbed = warningEmbed(
                "Permission Denied",
                `You do not have the \`manager_debug_toggle\` capability: ${debugDecision.reason}`,
            );
            await interaction.reply({
                embeds: [denyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        const subcommand = interaction.options.getSubcommand();
        if (subcommand !== "debug") {
            await interaction.reply({
                embeds: [warningEmbed("Unknown Subcommand", `Unsupported \`/manager\` subcommand: \`${subcommand}\``)],
                flags: ["Ephemeral"],
            });
            return;
        }

        const mode = interaction.options.getString("mode", true);
        const enabled = mode === "on";
        await deps.stateStore.setGuildManagerDebugEnabled(guildId, enabled);

        const debugEmbed = enabled
            ? successEmbed(
                  "Debug Enabled",
                  "Manager debug output is now enabled. Schema payloads will be shown.",
              )
            : infoEmbed(
                  "Debug Disabled",
                  "Manager debug output is now disabled.",
              );
        await interaction.reply({
            embeds: [debugEmbed],
            flags: ["Ephemeral"],
        });
    }

    const handleAccessCommand = createAccessCommandHandler({
        stateStore: deps.stateStore,
        getGuildPolicy: deps.getGuildPolicy,
    });

    return {
        ensureInstallationForGuild,
        handleManagerMessage,
        handleManagerActionButton,
        handleInitCommand,
        handleManagerCommand,
        handleAccessCommand,
    };
}
