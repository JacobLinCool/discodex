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
    renderThreadSettings,
    truncateForDiscord,
} from "./bot-helpers.js";
import type { CapabilityCheckArgs } from "./bot-manager.js";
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
            await interaction.reply({
                content: "Use this command inside a project thread.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const resolved = await deps.resolveProjectFromThreadChannel(
            guildId,
            channel,
        );
        if (!resolved) {
            await interaction.reply({
                content:
                    "This thread is not under a managed Discodex project forum channel.",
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
                content: `Unsupported /thread subcommand: ${subcommand}`,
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
            await interaction.reply({
                content: `No bot permission for \`${requiredCapability}\`: ${decision.reason}`,
                flags: ["Ephemeral"],
            });
            return;
        }

        if (group === "settings" && subcommand === "view") {
            const settings = await deps.stateStore.getThreadSettings(
                channel.id,
            );
            if (!settings) {
                await interaction.reply({
                    content: "Thread settings were not found.",
                    flags: ["Ephemeral"],
                });
                return;
            }

            await interaction.reply({
                content: truncateForDiscord(
                    renderThreadSettings(
                        settings,
                        resolved.project,
                        deps.runtimeConfig,
                        deps.workspaceRuntime,
                    ),
                ),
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
                await interaction.reply({
                    content: "Provide at least one setting field to update.",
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
                    await interaction.reply({
                        content: `Invalid worktree_name: ${formatError(error)}`,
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
                    await interaction.reply({
                        content: `Invalid reasoning_effort: ${rawReasoningEffort}`,
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.reasoningEffort = rawReasoningEffort;
            }
            if (typeof rawApprovalPolicy === "string") {
                if (!isApprovalMode(rawApprovalPolicy)) {
                    await interaction.reply({
                        content: `Invalid approval_policy: ${rawApprovalPolicy}`,
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.approvalPolicy = rawApprovalPolicy;
            }
            if (typeof rawSandboxMode === "string") {
                if (!isSandboxMode(rawSandboxMode)) {
                    await interaction.reply({
                        content: `Invalid sandbox_mode: ${rawSandboxMode}`,
                        flags: ["Ephemeral"],
                    });
                    return;
                }
                input.sandboxMode = rawSandboxMode;
            }
            if (typeof rawWebSearchMode === "string") {
                if (!isWebSearchMode(rawWebSearchMode)) {
                    await interaction.reply({
                        content: `Invalid web_search_mode: ${rawWebSearchMode}`,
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
            await interaction.reply({
                content: truncateForDiscord(
                    `Thread settings updated.\n\n${renderThreadSettings(
                        settings,
                        resolved.project,
                        deps.runtimeConfig,
                        deps.workspaceRuntime,
                    )}`,
                ),
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "pause") {
            await deps.stateStore.setProjectThreadStatus(channel.id, "paused");
            await interaction.reply({
                content:
                    "Thread paused. New messages will not trigger Discodex until `/thread resume`.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "resume") {
            await deps.stateStore.setProjectThreadStatus(channel.id, "active");
            await interaction.reply({
                content: "Thread resumed.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (subcommand === "reset_context") {
            await deps.stateStore.setProjectThreadCodexThreadId(
                channel.id,
                null,
            );
            await interaction.reply({
                content:
                    "Thread Discodex context reset. Next message starts a new Discodex thread.",
                flags: ["Ephemeral"],
            });
            return;
        }
    };
}
