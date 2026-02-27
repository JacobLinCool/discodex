import type { AnyThreadChannel, ChatInputCommandInteraction } from "discord.js";
import type { AccessDecision, CapabilityKey } from "../access-policy.js";
import {
    isApprovalMode,
    isModelReasoningEffort,
    isSandboxMode,
    isWebSearchMode,
} from "../codex-options.js";
import type { AppConfig } from "../config.js";
import { formatError } from "../errors.js";
import type {
    BotStateStore,
    Project,
    SetThreadSettingsInput,
} from "../storage/state.js";
import type { ManagedWorkspaceRuntime } from "../workspace/managed-workspace.js";
import {
    parseWorktreeNameInput,
    renderThreadSettingsEmbed,
    truncateForDiscord,
} from "./bot-helpers.js";
import type { CapabilityCheckArgs } from "./bot-manager.js";
import {
    errorEmbed,
    infoEmbed,
    successEmbed,
    warningEmbed,
} from "./embeds.js";
import { resolveGuildCommandContext } from "./interaction-context.js";

type ResolveProjectFromThreadChannel = (
    guildId: string,
    channel: AnyThreadChannel,
) => Promise<
    | {
          project: Project;
      }
    | undefined
>;

export function createThreadCommandHandler(deps: {
    runtimeConfig: AppConfig;
    stateStore: BotStateStore;
    workspaceRuntime: ManagedWorkspaceRuntime;
    checkCapability: (args: CapabilityCheckArgs) => Promise<AccessDecision>;
    resolveProjectFromThreadChannel: ResolveProjectFromThreadChannel;
}) {
    return async function handleThreadCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        const context = await resolveGuildCommandContext({
            interaction,
            stateStore: deps.stateStore,
            notInGuildMessage:
                "This command can only be used in guild threads.",
        });
        if (!context) {
            return;
        }
        const { guild, guildId, installation, member } = context;

        const channel = interaction.channel;
        if (!channel || !channel.isThread()) {
            const embed = warningEmbed(
                "Thread Required",
                "Use this command inside a project thread.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

        const resolved = await deps.resolveProjectFromThreadChannel(
            guildId,
            channel,
        );
        if (!resolved) {
            const embed = warningEmbed(
                "Not a Project Thread",
                "This thread is not under a managed Discodex project forum channel.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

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
                embeds: [warningEmbed("Unknown Subcommand", `Unsupported \`/thread\` subcommand: \`${subcommand}\``)],
                flags: ["Ephemeral"],
            });
            return;
        }

        const decision = await deps.checkCapability({
            guild,
            installation,
            member,
            actorId: interaction.user.id,
            capability: requiredCapability,
            context: `thread_command:${subcommand}`,
            auditAllow: true,
        });
        if (!decision.allowed) {
            const denyEmbed = warningEmbed(
                "Permission Denied",
                `You do not have the \`${requiredCapability}\` capability: ${decision.reason}`,
            );
            await interaction.reply({
                embeds: [denyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "settings" && subcommand === "view") {
            const settings = await deps.stateStore.getThreadSettings(
                channel.id,
            );
            if (!settings) {
                const embed = warningEmbed(
                    "Settings Not Found",
                    "Thread settings were not found. Try sending a message first to initialize the thread.",
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
                return;
            }

            const settingsEmbed = renderThreadSettingsEmbed(
                settings,
                resolved.project,
                deps.runtimeConfig,
                deps.workspaceRuntime,
            );
            await interaction.reply({
                embeds: [settingsEmbed],
                flags: ["Ephemeral"],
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
            const worktreeNameRaw = interaction.options.getString(
                "worktree_name",
                false,
            );
            const worktreeName = parseWorktreeNameInput(worktreeNameRaw);

            const hasAnyInput =
                typeof model === "string" ||
                typeof rawReasoningEffort === "string" ||
                typeof rawApprovalPolicy === "string" ||
                typeof rawSandboxMode === "string" ||
                typeof rawWebSearchMode === "string" ||
                typeof networkAccessEnabled === "boolean" ||
                worktreeName !== undefined;

            if (!hasAnyInput) {
                const embed = warningEmbed(
                    "No Changes",
                    "Provide at least one setting field to update.",
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
                return;
            }

            if (worktreeName && worktreeName !== null) {
                try {
                    await deps.workspaceRuntime.assertWorktreeExists({
                        workspaceId: resolved.project.workspaceId,
                        worktreeName,
                    });
                } catch (error) {
                    const embed = errorEmbed(
                        "Invalid Worktree",
                        `\`${worktreeName}\`: ${formatError(error)}`,
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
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
                    const embed = errorEmbed(
                        "Invalid Value",
                        `\`${rawReasoningEffort}\` is not a valid reasoning_effort.`,
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.reasoningEffort = rawReasoningEffort;
            }
            if (typeof rawApprovalPolicy === "string") {
                if (!isApprovalMode(rawApprovalPolicy)) {
                    const embed = errorEmbed(
                        "Invalid Value",
                        `\`${rawApprovalPolicy}\` is not a valid approval_policy.`,
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.approvalPolicy = rawApprovalPolicy;
            }
            if (typeof rawSandboxMode === "string") {
                if (!isSandboxMode(rawSandboxMode)) {
                    const embed = errorEmbed(
                        "Invalid Value",
                        `\`${rawSandboxMode}\` is not a valid sandbox_mode.`,
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.sandboxMode = rawSandboxMode;
            }
            if (typeof rawWebSearchMode === "string") {
                if (!isWebSearchMode(rawWebSearchMode)) {
                    const embed = errorEmbed(
                        "Invalid Value",
                        `\`${rawWebSearchMode}\` is not a valid web_search_mode.`,
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.webSearchMode = rawWebSearchMode;
            }
            if (typeof networkAccessEnabled === "boolean") {
                input.networkAccessEnabled = networkAccessEnabled;
            }
            if (worktreeName !== undefined) {
                input.worktreeName = worktreeName;
            }

            const settings = await deps.stateStore.setThreadSettings(input);
            const updatedEmbed = renderThreadSettingsEmbed(
                settings,
                resolved.project,
                deps.runtimeConfig,
                deps.workspaceRuntime,
            );
            updatedEmbed.setTitle("Thread Settings Updated");
            updatedEmbed.setColor(0x57f287); // success green
            await interaction.reply({
                embeds: [updatedEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "pause") {
            await deps.stateStore.setProjectThreadStatus(channel.id, "paused");
            const embed = warningEmbed(
                "Thread Paused",
                "New messages will not trigger Discodex until you run `/thread resume`.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "resume") {
            await deps.stateStore.setProjectThreadStatus(channel.id, "active");
            const embed = successEmbed(
                "Thread Resumed",
                "Discodex will now process new messages in this thread.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "reset_context") {
            await deps.stateStore.setProjectThreadCodexThreadId(
                channel.id,
                null,
            );
            const embed = infoEmbed(
                "Context Reset",
                "The next message in this thread will start a new Discodex conversation.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }
    };
}
