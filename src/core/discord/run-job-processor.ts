import {
    type Codex,
    type Input,
    type Thread,
    type ThreadEvent,
    type Usage,
    type UserInput,
} from "@openai/codex-sdk";
import { AttachmentBuilder, type Client } from "discord.js";
import path from "node:path";
import type { Logger } from "winston";
import type { CodexProfileRuntime } from "../codex-home.js";
import type { AppConfig } from "../config.js";
import { formatError } from "../errors.js";
import type {
    BotStateStore,
    Project,
    ProjectThread,
    ThreadSettings,
} from "../storage/state.js";
import type { ManagedWorkspaceRuntime } from "../workspace/managed-workspace.js";
import {
    buildInputWithAttachments,
    downloadMessageAttachments,
    type SourceAttachment,
} from "./attachments.js";
import {
    createRunProgressState,
    createThrottledStatusUpdater,
    getFailureEmbed,
    renderRunProgressLogFile,
    renderRunProgressMessage,
    resolveThreadOptions,
    updateRunProgressState,
    waitMs,
} from "./bot-helpers.js";
import { chunkText } from "./utils.js";

type ResolveProjectFromThreadChannel = (
    guildId: string,
    channel: import("discord.js").AnyThreadChannel,
) => Promise<
    | {
          project: Project;
          projectThread: ProjectThread;
      }
    | undefined
>;

export function createRunJobProcessor(deps: {
    client: Client;
    stateStore: BotStateStore;
    codexProfileRuntime: CodexProfileRuntime;
    runtimeConfig: AppConfig;
    workspaceRuntime: ManagedWorkspaceRuntime;
    botWorkspaceTempRoot: string;
    logger: Logger;
    resolveProjectFromThreadChannel: ResolveProjectFromThreadChannel;
}) {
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
        const resolved = await resolveThreadOptions({
            config: deps.runtimeConfig,
            project: args.project,
            settings: args.settings,
            workspaceRuntime: deps.workspaceRuntime,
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
            await deps.stateStore.setProjectThreadCodexThreadId(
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
        const runJob = await deps.stateStore.getRunJobByMessageId(messageId);
        if (!runJob) return;
        if (runJob.status === "done") return;

        const channel = await deps.client.channels.fetch(runJob.channelId);
        if (!channel || !channel.isThread()) {
            await deps.stateStore.markRunJobFailed(
                messageId,
                "Thread channel not found",
            );
            return;
        }

        const threadChannel = channel;
        await deps.stateStore.markRunJobProcessing(messageId);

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
                await deps.stateStore.markRunJobDone(messageId, []);
                return;
            }

            const context = await deps.resolveProjectFromThreadChannel(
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

            const settings = await deps.stateStore.getThreadSettings(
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
                tempRootDir: deps.botWorkspaceTempRoot,
                logger: deps.logger,
            });
            cleanupDownloadedFiles = downloadedAttachments.cleanup;

            const inputBody = buildInputWithAttachments(
                sourceMessage.content,
                downloadedAttachments.items,
            );

            if (!inputBody) {
                await deps.stateStore.markRunJobDone(messageId, []);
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
            const profileId = deps.codexProfileRuntime.resolveProfileId(
                runJob.authorId,
            );
            const codexClient =
                await deps.codexProfileRuntime.getCodexClient(profileId);

            if (deps.runtimeConfig.DISCORD_PROGRESS_UPDATES_ENABLED) {
                const initialPayload = renderRunProgressMessage({
                    state: progressState,
                    status: "running",
                    updateIntervalMs:
                        deps.runtimeConfig
                            .DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                });
                const progressMessage = await threadChannel.send({
                    embeds: initialPayload.embeds,
                });
                responseMessageIds.push(progressMessage.id);
                progressUpdater = createThrottledStatusUpdater({
                    statusMessage: progressMessage,
                    minIntervalMs:
                        deps.runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                    runJobMessageId: messageId,
                    logger: deps.logger,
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
                        deps.runtimeConfig.DISCORD_PROGRESS_MAX_RECENT_EVENTS,
                    );
                    progressUpdater.update(
                        renderRunProgressMessage({
                            state: progressState,
                            status: "running",
                            updateIntervalMs:
                                deps.runtimeConfig
                                    .DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                        }),
                    );
                },
            });

            progressState.usage = result.usage;
            if (progressUpdater) {
                const completedPayload = renderRunProgressMessage({
                    state: progressState,
                    status: "completed",
                    updateIntervalMs:
                        deps.runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                });
                await progressUpdater.flushNow(completedPayload);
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
                    content: "",
                    embeds: completedPayload.embeds,
                    attachments: [],
                    files: [logFile],
                });
            }

            const responseChunks = chunkText(
                result.finalResponse,
                deps.runtimeConfig.REPLY_CHUNK_SIZE,
            );
            for (let index = 0; index < responseChunks.length; index += 1) {
                if (
                    index > 0 &&
                    deps.runtimeConfig.DISCORD_REPLY_SEND_INTERVAL_MS > 0
                ) {
                    await waitMs(
                        deps.runtimeConfig.DISCORD_REPLY_SEND_INTERVAL_MS,
                    );
                }

                const chunk = responseChunks[index];
                const sent = await threadChannel.send(chunk);
                responseMessageIds.push(sent.id);
            }

            await deps.stateStore.markRunJobDone(messageId, responseMessageIds);
            await deps.stateStore.touchProjectThread(
                runJob.discordThreadId,
                Date.now(),
            );
        } catch (error) {
            const reason = formatError(error);
            progressState.lastError = reason;
            if (progressUpdater) {
                const failedPayload = renderRunProgressMessage({
                    state: progressState,
                    status: "failed",
                    updateIntervalMs:
                        deps.runtimeConfig.DISCORD_PROGRESS_UPDATE_INTERVAL_MS,
                });
                await progressUpdater.flushNow(failedPayload);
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
                    content: "",
                    embeds: failedPayload.embeds,
                    attachments: [],
                    files: [logFile],
                });
            }
            deps.logger.error("Failed to process run job", {
                messageId,
                error: reason,
            });
            await deps.stateStore.markRunJobFailed(messageId, reason);
            const failureEmbed = getFailureEmbed(reason, error);
            const failureMessage = await threadChannel.send({
                embeds: [failureEmbed],
            });
            responseMessageIds.push(failureMessage.id);
        } finally {
            if (cleanupDownloadedFiles) {
                try {
                    await cleanupDownloadedFiles();
                } catch (error) {
                    deps.logger.warn(
                        "Failed to cleanup attachment temp files",
                        {
                            messageId,
                            error: formatError(error),
                        },
                    );
                }
            }
        }
    }

    async function recoverPendingJobs() {
        await deps.stateStore.recoverStaleProcessingJobs(
            deps.runtimeConfig.PROCESSING_STALE_MS,
        );
        await deps.stateStore.expireManagerActions();

        const jobs = await deps.stateStore.listRunJobsByStatuses(["pending"], {
            limit: 200,
        });

        return jobs;
    }

    return {
        processQueuedRunJob,
        recoverPendingJobs,
    };
}
