import {
    type ApprovalMode,
    type FileChangeItem,
    type ModelReasoningEffort,
    type SandboxMode,
    type ThreadEvent,
    type ThreadItem,
    type ThreadOptions,
    type Usage,
    type WebSearchMode,
} from "@openai/codex-sdk";
import {
    EmbedBuilder,
    PermissionFlagsBits,
    type ChatInputCommandInteraction,
    type Message,
} from "discord.js";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import type { Logger } from "winston";
import { z } from "zod";
import { MissingCodexAuthError } from "../codex-home.js";
import {
    isApprovalMode,
    isModelReasoningEffort,
    isSandboxMode,
    isWebSearchMode,
} from "../codex-options.js";
import type { AppConfig } from "../config.js";
import { formatError } from "../errors.js";
import type { Project, ThreadSettings } from "../storage/state.js";
import type { ManagedWorkspaceRuntime } from "../workspace/managed-workspace.js";
import {
    EmbedColors,
    errorEmbed,
    infoEmbed,
    progressEmbed,
    successEmbed,
    warningEmbed,
} from "./embeds.js";
import type { ManagerAction } from "./manager-schema.js";

const managerActionIdSchema = z.object({
    scope: z.literal("manager-action"),
    decision: z.enum(["confirm", "cancel"]),
    id: z.coerce.number().int().positive(),
});

// Utility helpers shared by manager, thread runtime, and slash command handlers.
export { formatError };

export function isInteractionAdmin(interaction: ChatInputCommandInteraction) {
    return (
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    );
}

export function slugifyProjectName(name: string) {
    const normalized = name
        .toLowerCase()
        .replace(/[^a-z0-9-\s_]/g, "")
        .replace(/[\s_]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
    return normalized.length > 0 ? normalized.slice(0, 96) : "project";
}

export function ensureDirectoryPath(directoryPath: string, label: string) {
    const resolvedPath = path.resolve(directoryPath);
    if (!existsSync(resolvedPath)) {
        mkdirSync(resolvedPath, { recursive: true });
    }

    const stat = statSync(resolvedPath);
    if (!stat.isDirectory()) {
        throw new Error(`${label} is not a directory: ${resolvedPath}`);
    }

    return resolvedPath;
}

export function asApprovalPolicy(
    value: string | null | undefined,
): ApprovalMode | undefined {
    if (!value || !isApprovalMode(value)) return undefined;
    return value;
}

export function asReasoningEffort(
    value: string | null | undefined,
): ModelReasoningEffort | undefined {
    if (!value || !isModelReasoningEffort(value)) return undefined;
    return value;
}

export function asSandboxMode(
    value: string | null | undefined,
): SandboxMode | undefined {
    if (!value || !isSandboxMode(value)) return undefined;
    return value;
}

export function asWebSearchMode(
    value: string | null | undefined,
): WebSearchMode | undefined {
    if (!value || !isWebSearchMode(value)) return undefined;
    return value;
}

export function buildManagerActionCustomId(
    decision: "confirm" | "cancel",
    managerActionId: number,
) {
    return `manager-action:${decision}:${managerActionId}`;
}

export function parseManagerActionCustomId(customId: string) {
    const [scope, decision, id] = customId.split(":");
    const parsed = managerActionIdSchema.safeParse({ scope, decision, id });
    if (!parsed.success) return undefined;
    return parsed.data;
}

export function summarizeActions(actions: ManagerAction[]) {
    if (actions.length === 0) return "(empty action list)";

    return actions
        .map((action, index) => {
            switch (action.type) {
                case "create_project":
                    if (action.repository_source === "clone") {
                        return `${index + 1}. create project \`${action.project_name}\` by cloning \`${action.clone_url}\`${action.clone_branch ? ` (branch ${action.clone_branch})` : ""}`;
                    }
                    return `${index + 1}. create project \`${action.project_name}\` with new git repository`;
                case "create_worktree":
                    return `${index + 1}. create worktree \`${action.worktree_name}\` on branch \`${action.branch_name}\`${action.start_ref ? ` from ${action.start_ref}` : ""}`;
                case "list_worktrees":
                    return `${index + 1}. list worktrees`;
                case "delete_worktree":
                    return `${index + 1}. delete worktree \`${action.worktree_name}\``;
                case "rename_project":
                    return `${index + 1}. rename project to \`${action.new_name}\``;
                case "archive_project":
                    return `${index + 1}. archive project`;
                case "restore_project":
                    return `${index + 1}. restore project`;
                case "list_projects":
                    return `${index + 1}. list projects`;
                case "set_project_defaults":
                    return `${index + 1}. set project defaults`;
                case "show_status":
                    return `${index + 1}. show status`;
                default:
                    return `${index + 1}. ${JSON.stringify(action)}`;
            }
        })
        .join("\n");
}

export function truncateForDiscord(input: string, max = 1800) {
    if (input.length <= max) return input;
    return `${input.slice(0, max - 3)}...`;
}

type RunProgressStatus = "in_progress" | "completed" | "failed" | null;

export type RunProgressState = {
    startedAtMs: number;
    eventCount: number;
    itemsStarted: number;
    itemsCompleted: number;
    itemsFailed: number;
    usage: Usage | null;
    threadId: string | null;
    lastError: string | null;
    itemStates: Map<
        string,
        { type: ThreadItem["type"]; status: RunProgressStatus }
    >;
    recent: string[];
    history: string[];
};

type ActiveProgressKind =
    | "command_execution"
    | "mcp_tool_call"
    | "web_search"
    | "file_change"
    | "reasoning"
    | "agent_message"
    | "todo_list"
    | "error"
    | "other";

function formatElapsed(ms: number) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${seconds}s`;
}

export function waitMs(ms: number) {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, Math.max(0, ms));
    });
}

export type ProgressMessagePayload = {
    content: string;
    embeds: EmbedBuilder[];
};

export function createThrottledStatusUpdater(args: {
    statusMessage: Message;
    minIntervalMs: number;
    runJobMessageId: string;
    logger: Logger;
}) {
    let queuedPayload: ProgressMessagePayload | null = null;
    let timer: NodeJS.Timeout | null = null;
    let inFlight: Promise<void> | null = null;
    let lastContent = args.statusMessage.content;
    let lastEditAt = Date.now();

    async function flush() {
        while (queuedPayload !== null) {
            const next = queuedPayload;
            queuedPayload = null;

            if (!next || next.content === lastContent) {
                continue;
            }

            try {
                await args.statusMessage.edit({
                    content: "",
                    embeds: next.embeds,
                });
                lastContent = next.content;
                lastEditAt = Date.now();
            } catch (error) {
                args.logger.warn("Failed to edit progress status message", {
                    runJobMessageId: args.runJobMessageId,
                    statusMessageId: args.statusMessage.id,
                    error: formatError(error),
                });
            }
        }
    }

    function schedule() {
        if (timer || inFlight) return;
        const waitMs = Math.max(
            0,
            args.minIntervalMs - (Date.now() - lastEditAt),
        );

        timer = setTimeout(() => {
            timer = null;
            inFlight = flush().finally(() => {
                inFlight = null;
                if (queuedPayload !== null) {
                    schedule();
                }
            });
        }, waitMs);
    }

    return {
        statusMessage: args.statusMessage,
        update(payload: ProgressMessagePayload) {
            queuedPayload = payload;
            schedule();
        },
        async flushNow(payload?: ProgressMessagePayload) {
            if (payload) {
                queuedPayload = payload;
            }

            if (timer) {
                clearTimeout(timer);
                timer = null;
            }

            if (inFlight) {
                await inFlight;
            }

            await flush();
        },
    };
}

function compactLine(input: string, max = 120) {
    const normalized = input.replace(/\s+/g, " ").trim();
    if (normalized.length <= max) return normalized;
    return `${normalized.slice(0, max - 3)}...`;
}

function compactAbsolutePath(pathValue: string, keepSegments = 3) {
    if (!pathValue.startsWith("/")) return pathValue;
    const segments = pathValue
        .split("/")
        .filter((segment) => segment.length > 0);
    if (segments.length <= keepSegments) return pathValue;
    return `/.../${segments.slice(-keepSegments).join("/")}`;
}

function compactPathLikeTokens(input: string) {
    return input.replace(/\/[^\s"'`]+/g, (token) => compactAbsolutePath(token));
}

function unwrapShellCommand(command: string) {
    const normalized = command.trim();
    const shellWrapped = normalized.match(
        /^\/bin\/(?:zsh|bash|sh)\s+-lc\s+(['"])([\s\S]*)\1$/,
    );
    if (shellWrapped?.[2]) {
        return shellWrapped[2];
    }
    return normalized;
}

function summarizeCommandForProgress(command: string, max = 88) {
    const unwrapped = unwrapShellCommand(command);
    return compactLine(compactPathLikeTokens(unwrapped), max);
}

function summarizeFileChangesForProgress(changes: FileChangeItem["changes"]) {
    if (changes.length === 0) {
        return "no file paths";
    }

    const preview = changes.slice(0, 3).map((change) => {
        const marker =
            change.kind === "add" ? "+" : change.kind === "delete" ? "-" : "~";
        return `${marker}${compactLine(change.path, 48)}`;
    });
    const extra = changes.length > 3 ? ` (+${changes.length - 3} more)` : "";
    return `${preview.join(", ")}${extra}`;
}

function getItemProgressStatus(item: ThreadItem): RunProgressStatus {
    switch (item.type) {
        case "command_execution":
            return item.status;
        case "mcp_tool_call":
            return item.status;
        case "file_change":
            return item.status;
        default:
            return null;
    }
}

function describeProgressItemEvent(
    eventType: "item.started" | "item.completed",
    item: ThreadItem,
): string | undefined {
    if (item.type === "agent_message") {
        if (eventType === "item.completed") {
            return item.text;
        }
        return undefined;
    }

    switch (item.type) {
        case "command_execution":
            if (eventType === "item.started") {
                return `cmd start: \`${summarizeCommandForProgress(item.command)}\``;
            }
            return `cmd done(${item.exit_code ?? "?"}): \`${summarizeCommandForProgress(
                item.command,
                76,
            )}\``;
        case "mcp_tool_call":
            return `${eventType === "item.started" ? "tool start" : "tool done"}: ${item.server}/${item.tool}`;
        case "web_search":
            return `web search: ${compactLine(item.query, 90)}`;
        case "file_change":
            return `files ${item.status}: ${summarizeFileChangesForProgress(item.changes)}`;
        case "reasoning":
            return eventType === "item.completed"
                ? `${compactLine(item.text, 90)}`
                : undefined;
        case "todo_list":
            return `todo list updated (${item.items.length} items)`;
        case "error":
            return `item error: ${compactLine(item.message, 90)}`;
        default:
            return undefined;
    }
}

function pushRecentProgressLine(
    state: RunProgressState,
    line: string | undefined,
    maxRecentLines: number,
) {
    if (!line) return;
    state.history.push(line);
    state.recent.push(line);
    while (state.recent.length > maxRecentLines) {
        state.recent.shift();
    }
}

export function updateRunProgressState(
    state: RunProgressState,
    event: ThreadEvent,
    maxRecentLines: number,
) {
    state.eventCount += 1;

    switch (event.type) {
        case "thread.started":
            state.threadId = event.thread_id;
            pushRecentProgressLine(
                state,
                `thread started: ${compactLine(event.thread_id, 36)}`,
                maxRecentLines,
            );
            return;
        case "turn.started":
            pushRecentProgressLine(state, "turn started", maxRecentLines);
            return;
        case "turn.completed":
            state.usage = event.usage;
            pushRecentProgressLine(state, "turn completed", maxRecentLines);
            return;
        case "turn.failed":
            state.lastError = event.error.message;
            pushRecentProgressLine(
                state,
                `turn failed: ${compactLine(event.error.message, 90)}`,
                maxRecentLines,
            );
            return;
        case "error":
            state.lastError = event.message;
            pushRecentProgressLine(
                state,
                `stream error: ${compactLine(event.message, 90)}`,
                maxRecentLines,
            );
            return;
        case "item.started": {
            state.itemsStarted += 1;
            state.itemStates.set(event.item.id, {
                type: event.item.type,
                status: getItemProgressStatus(event.item) ?? "in_progress",
            });
            pushRecentProgressLine(
                state,
                describeProgressItemEvent("item.started", event.item),
                maxRecentLines,
            );
            return;
        }
        case "item.updated": {
            const previous = state.itemStates.get(event.item.id);
            const status =
                getItemProgressStatus(event.item) ?? previous?.status ?? null;
            state.itemStates.set(event.item.id, {
                type: event.item.type,
                status,
            });
            return;
        }
        case "item.completed": {
            state.itemsCompleted += 1;
            const status = getItemProgressStatus(event.item) ?? "completed";
            if (status === "failed") {
                state.itemsFailed += 1;
            }
            state.itemStates.set(event.item.id, {
                type: event.item.type,
                status,
            });
            pushRecentProgressLine(
                state,
                describeProgressItemEvent("item.completed", event.item),
                maxRecentLines,
            );
            return;
        }
        default:
            return;
    }
}

function summarizeInProgressItems(state: RunProgressState) {
    const counts = new Map<ThreadItem["type"], number>();
    for (const item of state.itemStates.values()) {
        if (item.status !== "in_progress") continue;
        counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
    }

    if (counts.size === 0) {
        return "none";
    }

    return Array.from(counts.entries())
        .map(([type, count]) => `${type}:${count}`)
        .join(", ");
}

function buildRollingDetailLines(state: RunProgressState, maxLines: number) {
    if (state.recent.length === 0) return [];
    return state.recent
        .slice(-maxLines)
        .map((line) => `- ${compactLine(line, 118)}`);
}

function summarizeActiveKinds(state: RunProgressState) {
    const counts = new Map<ActiveProgressKind, number>();
    for (const item of state.itemStates.values()) {
        if (item.status !== "in_progress") continue;

        const kind: ActiveProgressKind =
            item.type === "command_execution" ||
            item.type === "mcp_tool_call" ||
            item.type === "web_search" ||
            item.type === "file_change" ||
            item.type === "reasoning" ||
            item.type === "agent_message" ||
            item.type === "todo_list" ||
            item.type === "error"
                ? item.type
                : "other";

        counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }

    return counts;
}

function summarizeFriendlyActivity(state: RunProgressState) {
    const active = summarizeActiveKinds(state);
    if (active.size === 0) {
        if (state.itemsCompleted === 0) {
            return "starting";
        }
        return "finalizing response";
    }

    if ((active.get("command_execution") ?? 0) > 0) {
        return "running project commands";
    }
    if ((active.get("web_search") ?? 0) > 0) {
        return "searching context";
    }
    if ((active.get("mcp_tool_call") ?? 0) > 0) {
        return "calling tools";
    }
    if ((active.get("reasoning") ?? 0) > 0) {
        return "analyzing";
    }
    if ((active.get("file_change") ?? 0) > 0) {
        return "updating files";
    }
    if ((active.get("agent_message") ?? 0) > 0) {
        return "writing response";
    }
    if ((active.get("todo_list") ?? 0) > 0) {
        return "organizing tasks";
    }
    if ((active.get("error") ?? 0) > 0) {
        return "handling an issue";
    }
    return "processing";
}

export function renderRunProgressMessage(args: {
    state: RunProgressState;
    status: "running" | "completed" | "failed";
    updateIntervalMs: number;
    verbose?: boolean;
}): ProgressMessagePayload {
    const { state } = args;
    const elapsed = formatElapsed(Date.now() - state.startedAtMs);

    if (args.verbose === true) {
        const title =
            args.status === "running"
                ? "Discodex Running..."
                : args.status === "completed"
                  ? "Discodex Completed"
                  : "Discodex Failed";
        const color =
            args.status === "running"
                ? EmbedColors.Progress
                : args.status === "completed"
                  ? EmbedColors.Success
                  : EmbedColors.Error;

        const embed = new EmbedBuilder().setColor(color).setTitle(title).setTimestamp();
        embed.addFields(
            { name: "Elapsed", value: elapsed, inline: true },
            {
                name: "Events",
                value: `${state.eventCount}`,
                inline: true,
            },
            {
                name: "Items",
                value: `started: ${state.itemsStarted} | completed: ${state.itemsCompleted} | failed: ${state.itemsFailed}`,
                inline: false,
            },
            {
                name: "In Progress",
                value: summarizeInProgressItems(state),
                inline: false,
            },
        );

        if (state.threadId) {
            embed.addFields({
                name: "Discodex Thread",
                value: compactLine(state.threadId, 36),
                inline: false,
            });
        }

        if (state.usage) {
            embed.addFields({
                name: "Usage",
                value: `in=${state.usage.input_tokens}, cached=${state.usage.cached_input_tokens}, out=${state.usage.output_tokens}`,
                inline: false,
            });
        }

        if (state.lastError && args.status === "failed") {
            embed.addFields({
                name: "Error",
                value: compactLine(state.lastError, 240),
                inline: false,
            });
        }

        if (state.recent.length > 0) {
            const recentLines = state.recent.map((line) => `- ${line}`).join("\n");
            embed.addFields({
                name: "Recent Events",
                value: truncateForDiscord(recentLines, 1024),
                inline: false,
            });
        }

        if (args.status === "running") {
            embed.setFooter({
                text: `Discodex | Updates every ~${Math.max(1, Math.round(args.updateIntervalMs / 1000))}s`,
            });
        } else {
            embed.setFooter({ text: "Discodex" });
        }

        const content = `${title} (${elapsed})`;
        return { content, embeds: [embed] };
    }

    if (args.status === "running") {
        const activity = summarizeFriendlyActivity(state);
        const rollingDetails = buildRollingDetailLines(state, 5);
        const embed = progressEmbed("Discodex Running...");
        embed.addFields(
            { name: "Elapsed", value: elapsed, inline: true },
            { name: "Activity", value: activity, inline: true },
            {
                name: "Progress",
                value: `${state.itemsCompleted} completed, ${state.itemsFailed} failed`,
                inline: true,
            },
        );
        if (rollingDetails.length > 0) {
            embed.addFields({
                name: "Recent Activity",
                value: truncateForDiscord(rollingDetails.join("\n"), 1024),
                inline: false,
            });
        }
        embed.setFooter({
            text: `Discodex | Updates every ~${Math.max(1, Math.round(args.updateIntervalMs / 1000))}s`,
        });
        const content = `Discodex is working... (${elapsed})`;
        return { content, embeds: [embed] };
    }

    if (args.status === "completed") {
        const embed = successEmbed("Discodex Completed");
        embed.addFields(
            { name: "Elapsed", value: elapsed, inline: true },
            {
                name: "Steps Completed",
                value: `${state.itemsCompleted}`,
                inline: true,
            },
        );
        if (state.itemsFailed > 0) {
            embed.addFields({
                name: "Warnings",
                value: `${state.itemsFailed} step(s) failed`,
                inline: true,
            });
        }
        embed.addFields({
            name: "Activity Log",
            value: "See attached file",
            inline: false,
        });
        const content = `Discodex completed. (${elapsed})`;
        return { content, embeds: [embed] };
    }

    // failed
    const embed = errorEmbed("Discodex Failed");
    embed.addFields(
        { name: "Elapsed", value: elapsed, inline: true },
        {
            name: "Error",
            value: compactLine(state.lastError ?? "unknown error", 240),
            inline: false,
        },
        {
            name: "Activity Log",
            value: "See attached file",
            inline: false,
        },
    );
    const content = `Discodex failed. (${elapsed})`;
    return { content, embeds: [embed] };
}

export function renderRunProgressLogFile(args: {
    state: RunProgressState;
    status: "completed" | "failed";
    runJobMessageId: string;
}) {
    const elapsed = formatElapsed(Date.now() - args.state.startedAtMs);
    const lines: string[] = [
        "# Discodex Run Log",
        "",
        `- run job message id: ${args.runJobMessageId}`,
        `- status: ${args.status}`,
        `- elapsed: ${elapsed}`,
        `- events: ${args.state.eventCount}`,
        `- items started: ${args.state.itemsStarted}`,
        `- items completed: ${args.state.itemsCompleted}`,
        `- items failed: ${args.state.itemsFailed}`,
    ];

    if (args.state.usage) {
        lines.push(
            `- usage: in=${args.state.usage.input_tokens}, cached=${args.state.usage.cached_input_tokens}, out=${args.state.usage.output_tokens}`,
        );
    }

    if (args.state.lastError) {
        lines.push(`- error: ${args.state.lastError}`);
    }

    lines.push("", "## Activity Log");

    if (args.state.history.length === 0) {
        lines.push("(no activity events captured)");
    } else {
        for (const line of args.state.history) {
            lines.push(`- ${line}`);
        }
    }

    return lines.join("\n");
}

export function buildManagerPrompt(args: {
    guildName: string;
    guildId: string;
    requesterId: string;
    requesterDisplayName: string;
    isAdmin: boolean;
    inputText: string;
    projects: Project[];
}) {
    const projectLines =
        args.projects.length === 0
            ? "(no projects yet)"
            : args.projects
                  .map(
                      (project) =>
                          `- id=${project.id}; channel_id=${project.channelId}; name=${project.name}; status=${project.status}; workspace_id=${project.workspaceId}`,
                  )
                  .join("\n");

    return [
        "You are the Discodex manager controller for a Discord guild.",
        "Return ONLY JSON that matches the provided schema.",
        "If user intent is unclear, set kind='reply' and fill clarification_question.",
        "Use kind='propose_actions' only when input is actionable.",
        "Mutating actions should set requires_confirmation=true.",
        "Never invent repository/worktree identifiers or git sources.",
        "For create_project include repository_source ('init' or 'clone').",
        "If repository_source='clone', include clone_url and optional clone_branch.",
        "For create_worktree include worktree_name and branch_name. Use start_ref only when asked.",
        "",
        `Guild: ${args.guildName} (${args.guildId})`,
        `Requester: ${args.requesterDisplayName} (${args.requesterId})`,
        `Requester admin: ${args.isAdmin ? "yes" : "no"}`,
        "",
        "Projects snapshot:",
        projectLines,
        "",
        "User request:",
        args.inputText.trim(),
    ].join("\n");
}

export function renderMissingCodexAuthEmbed(
    error: MissingCodexAuthError,
    context: "manager" | "thread",
) {
    const title =
        context === "manager"
            ? "Manager Authentication Required"
            : "Authentication Required";
    const description =
        context === "manager"
            ? "Manager planning cannot run because Codex is not logged in."
            : "Discodex cannot process this thread message because Codex is not logged in.";
    const embed = errorEmbed(title, description);
    embed.addFields(
        {
            name: "What to Try",
            value: "Run `/auth login` and retry.",
            inline: false,
        },
        {
            name: "Details",
            value: truncateForDiscord(error.message, 1024),
            inline: false,
        },
    );
    return embed;
}

export function getManagerPlanningFailureEmbed(error: unknown) {
    if (error instanceof MissingCodexAuthError) {
        return renderMissingCodexAuthEmbed(error, "manager");
    }

    const reason = formatError(error);
    const embed = errorEmbed(
        "Manager Planning Failed",
        truncateForDiscord(reason, 1024),
    );
    embed.addFields({
        name: "What to Try",
        value: "Check the activity log for details. If this persists, try again later.",
        inline: false,
    });
    return embed;
}

export function getFailureEmbed(error: string, cause?: unknown) {
    if (cause instanceof MissingCodexAuthError) {
        return renderMissingCodexAuthEmbed(cause, "thread");
    }

    const embed = errorEmbed(
        "Thread Processing Failed",
        truncateForDiscord(error, 1024),
    );
    let suggestion = "Check the activity log for details.";
    if (error.includes("paused")) {
        suggestion = "Run `/thread resume` to continue.";
    } else if (error.includes("archived")) {
        suggestion = "This thread is archived and cannot be processed.";
    }
    embed.addFields({
        name: "What to Try",
        value: suggestion,
        inline: false,
    });
    return embed;
}

export function formatRoleMention(roleId: string) {
    return `<@&${roleId}>`;
}

export function createRunProgressState(): RunProgressState {
    return {
        startedAtMs: Date.now(),
        eventCount: 0,
        itemsStarted: 0,
        itemsCompleted: 0,
        itemsFailed: 0,
        usage: null,
        threadId: null,
        lastError: null,
        itemStates: new Map(),
        recent: [],
        history: [],
    };
}

function formatSettingValue(
    override: string | null | undefined,
    effective: string,
) {
    if (override != null) return override;
    return `_(inherit: ${effective})_`;
}

export function renderThreadSettingsEmbed(
    settings: ThreadSettings,
    project: Project,
    config: AppConfig,
    workspaceRuntime: ManagedWorkspaceRuntime,
) {
    const effectiveModel =
        settings.model ??
        project.defaultModel ??
        config.DEFAULT_MODEL ??
        "(unset)";
    const effectiveReasoning =
        settings.reasoningEffort ??
        project.defaultReasoningEffort ??
        config.DEFAULT_REASONING_EFFORT ??
        "(unset)";
    const effectiveApproval =
        settings.approvalPolicy ??
        project.defaultApprovalPolicy ??
        config.DEFAULT_APPROVAL_POLICY ??
        "(unset)";
    const effectiveSandbox =
        settings.sandboxMode ??
        project.defaultSandboxMode ??
        config.DEFAULT_SANDBOX_MODE ??
        "(unset)";
    const effectiveWebSearch =
        settings.webSearchMode ??
        project.defaultWebSearchMode ??
        config.DEFAULT_WEB_SEARCH_MODE ??
        "(unset)";

    const effectiveNetworkAccess =
        settings.networkAccessEnabled ??
        project.defaultNetworkAccessEnabled ??
        config.DEFAULT_NETWORK_ACCESS_ENABLED;

    const effectiveWorkingDirectory = workspaceRuntime.resolveWorkingDirectory(
        project.workspaceId,
        settings.worktreeName,
    );

    const networkOverride =
        settings.networkAccessEnabled === null
            ? null
            : settings.networkAccessEnabled
              ? "true"
              : "false";

    const overridesLines = [
        `**model:** ${formatSettingValue(settings.model, effectiveModel)}`,
        `**reasoning_effort:** ${formatSettingValue(settings.reasoningEffort, effectiveReasoning)}`,
        `**approval_policy:** ${formatSettingValue(settings.approvalPolicy, effectiveApproval)}`,
        `**sandbox_mode:** ${formatSettingValue(settings.sandboxMode, effectiveSandbox)}`,
        `**web_search_mode:** ${formatSettingValue(settings.webSearchMode, effectiveWebSearch)}`,
        `**network_access:** ${formatSettingValue(networkOverride, effectiveNetworkAccess ? "true" : "false")}`,
        `**worktree:** ${settings.worktreeName ?? "_(repository)_"}`,
    ];

    const embed = infoEmbed("Thread Settings");
    embed.addFields(
        {
            name: "Thread Overrides",
            value: overridesLines.join("\n"),
            inline: false,
        },
        { name: "Model", value: effectiveModel, inline: true },
        { name: "Reasoning", value: effectiveReasoning, inline: true },
        { name: "Approval", value: effectiveApproval, inline: true },
        { name: "Sandbox", value: effectiveSandbox, inline: true },
        { name: "Web Search", value: effectiveWebSearch, inline: true },
        {
            name: "Network",
            value: effectiveNetworkAccess ? "true" : "false",
            inline: true,
        },
        { name: "Workspace", value: project.workspaceId, inline: true },
        {
            name: "Working Dir",
            value: effectiveWorkingDirectory,
            inline: true,
        },
    );

    return embed;
}


export async function resolveThreadOptions(args: {
    config: AppConfig;
    project: Project;
    settings: ThreadSettings;
    workspaceRuntime: ManagedWorkspaceRuntime;
}): Promise<{ workingDirectory: string; threadOptions: ThreadOptions }> {
    const workingDirectory = args.workspaceRuntime.resolveWorkingDirectory(
        args.project.workspaceId,
        args.settings.worktreeName,
    );
    if (args.settings.worktreeName) {
        await args.workspaceRuntime.assertWorktreeExists({
            workspaceId: args.project.workspaceId,
            worktreeName: args.settings.worktreeName,
        });
    }
    await args.workspaceRuntime.assertGitRepository(workingDirectory);

    const threadOptions: ThreadOptions = {
        workingDirectory,
        model:
            args.settings.model ??
            args.project.defaultModel ??
            args.config.DEFAULT_MODEL,
        modelReasoningEffort: asReasoningEffort(
            args.settings.reasoningEffort ??
                args.project.defaultReasoningEffort ??
                args.config.DEFAULT_REASONING_EFFORT,
        ),
        approvalPolicy: asApprovalPolicy(
            args.settings.approvalPolicy ??
                args.project.defaultApprovalPolicy ??
                args.config.DEFAULT_APPROVAL_POLICY,
        ),
        sandboxMode: asSandboxMode(
            args.settings.sandboxMode ??
                args.project.defaultSandboxMode ??
                args.config.DEFAULT_SANDBOX_MODE,
        ),
        webSearchMode: asWebSearchMode(
            args.settings.webSearchMode ??
                args.project.defaultWebSearchMode ??
                args.config.DEFAULT_WEB_SEARCH_MODE,
        ),
        networkAccessEnabled:
            args.settings.networkAccessEnabled ??
            args.project.defaultNetworkAccessEnabled ??
            args.config.DEFAULT_NETWORK_ACCESS_ENABLED,
    };

    if (args.settings.additionalDirectories.length > 0) {
        threadOptions.additionalDirectories =
            args.settings.additionalDirectories;
    }

    return {
        workingDirectory,
        threadOptions,
    };
}

export function parseWorktreeNameInput(
    raw: string | null,
): string | null | undefined {
    if (raw === null) return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (trimmed === "-" || trimmed === "__clear__") return null;
    return trimmed.toLowerCase();
}
