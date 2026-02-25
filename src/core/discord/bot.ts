import { ChannelType, Client, GatewayIntentBits, Partials } from "discord.js";
import path from "node:path";
import { CodexRunner } from "../codex/codex.js";
import type { AppConfig } from "../config.js";
import { createAppLogger } from "../logger.js";
import { BotStateStore } from "../storage/state.js";
import {
    buildPromptWithAttachments,
    downloadMessageAttachments,
    type SourceAttachment,
} from "./attachments.js";
import { chunkText, createQueueRunner } from "./utils.js";

function formatError(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

type ReplyableTextChannel = {
    id: string;
    send: (content: string) => Promise<{ id: string }>;
    sendTyping: () => Promise<unknown>;
};

type QueueMessageChannel = ReplyableTextChannel & {
    messages: {
        fetch: (messageId: string) => Promise<{
            id: string;
            content: string;
            attachments: {
                size: number;
                values: () => IterableIterator<{
                    id: string;
                    url: string;
                    name: string | null;
                    contentType: string | null;
                    size: number;
                }>;
            };
        }>;
    };
};

function isReplyableTextChannel(
    channel: unknown,
): channel is ReplyableTextChannel {
    return (
        typeof channel === "object" &&
        channel !== null &&
        "send" in channel &&
        typeof (channel as { send: (value: string) => unknown }).send ===
            "function" &&
        "sendTyping" in channel &&
        typeof (channel as { sendTyping: () => unknown }).sendTyping ===
            "function" &&
        "id" in channel &&
        typeof (channel as { id: string }).id === "string"
    );
}

function isQueueMessageChannel(
    channel: unknown,
): channel is QueueMessageChannel {
    return (
        isReplyableTextChannel(channel) &&
        "messages" in channel &&
        typeof (
            channel as {
                messages?: { fetch?: (messageId: string) => Promise<unknown> };
            }
        ).messages?.fetch === "function"
    );
}

function getMessageJobFailureReply(error: string) {
    return `Codex failed to process your request:\n\`\`\`\n${error}\n\`\`\``;
}

export function startBot(config: AppConfig) {
    const logger = createAppLogger({
        level: config.LOG_LEVEL,
        logDir: config.LOG_DIR,
        serviceName: "discord-bot",
    });
    const client = new Client({
        intents: [
            GatewayIntentBits.DirectMessages,
            GatewayIntentBits.MessageContent,
        ],
        partials: [Partials.Channel],
    });

    const stateStore = new BotStateStore(config.STATE_DB_PATH);
    const queueCodexRun = createQueueRunner(logger);

    const codexRunner = new CodexRunner(
        {
            CODEX_BIN: config.CODEX_BIN,
            BOT_WORKSPACES: config.BOT_WORKSPACES,
        },
        {
            initialThreadId: stateStore.getCodexThreadState()?.threadId,
            onThreadIdUpdate: (threadId) =>
                stateStore.setCodexThreadState(threadId),
        },
    );

    codexRunner.on("stderr", (chunk) => {
        logger.warn("Codex stderr", { chunk: chunk.trim() });
    });
    codexRunner.on("failed", (error) => {
        logger.error("Codex failed", { error: error.message });
    });

    async function processQueuedMessage(messageId: string) {
        const job = stateStore.getQueuedMessage(messageId);
        if (!job) return;
        if (job.status === "done") return;

        const channelRaw = await client.channels.fetch(job.channelId);
        if (!isQueueMessageChannel(channelRaw)) {
            stateStore.markMessageFailed(
                messageId,
                "Channel not available for text response",
            );
            return;
        }

        stateStore.markMessageProcessing(messageId);
        const textChannel = channelRaw;
        let cleanupDownloadedFiles: (() => Promise<void>) | undefined;

        try {
            const sourceMessage = await textChannel.messages.fetch(
                job.messageId,
            );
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
                tempRootDir: path.join(config.BOT_WORKSPACES, ".tmp"),
                logger,
            });
            cleanupDownloadedFiles = downloadedAttachments.cleanup;
            const prompt = buildPromptWithAttachments(
                sourceMessage.content,
                downloadedAttachments.items,
            );
            if (!prompt.trim()) {
                throw new Error("Message content and attachments are empty");
            }

            await textChannel.sendTyping();
            const result = await codexRunner.run(prompt);
            const replyMessageIds: string[] = [];
            for (const text of chunkText(result, config.REPLY_CHUNK_SIZE)) {
                const sent = await textChannel.send(text);
                replyMessageIds.push(sent.id);
            }
            stateStore.markMessageDone(messageId, replyMessageIds);
        } catch (error) {
            const reason = formatError(error);
            stateStore.markMessageFailed(messageId, reason);
            await textChannel.send(getMessageJobFailureReply(reason));
            throw error;
        } finally {
            if (cleanupDownloadedFiles) {
                try {
                    await cleanupDownloadedFiles();
                } catch (error) {
                    logger.warn("Failed to cleanup downloaded attachments", {
                        messageId,
                        error: formatError(error),
                    });
                }
            }
        }
    }

    async function recoverPendingJobsOnReady() {
        stateStore.recoverStaleProcessingJobs(config.PROCESSING_STALE_MS);
        const pendingJobs = stateStore.getJobsByStatuses(["pending"], {
            limit: 200,
        });
        for (const job of pendingJobs) {
            await queueCodexRun(() => processQueuedMessage(job.messageId));
        }
    }

    client.on("messageCreate", async (message) => {
        if (message.author.bot) return;
        if (message.channel.type !== ChannelType.DM) return;
        if (message.author.id !== config.DISCORD_OWNER_ID) return;

        const prompt = message.content.trim();
        if (!prompt && message.attachments.size === 0) {
            await message.reply("請直接輸入要交給 Codex 的內容，或附上檔案。");
            return;
        }

        const job = stateStore.addOrUpdateQueuedMessage({
            messageId: message.id,
            channelId: message.channelId,
            authorId: message.author.id,
        });

        if (job.status === "done") {
            await message.reply("這則訊息已經處理完成。");
            return;
        }

        await queueCodexRun(async () => {
            try {
                await processQueuedMessage(message.id);
            } catch (error) {
                const reason = formatError(error);
                logger.error("Failed to process queued message", {
                    messageId: message.id,
                    error: reason,
                });
            }
        });
    });

    client.once("clientReady", async () => {
        logger.info("Bot ready", { tag: client.user?.tag });
        logger.info("Loaded bot queue state", stateStore.getJobStatusSummary());
        await recoverPendingJobsOnReady();
    });

    client.login(config.DISCORD_TOKEN).catch((error) => {
        logger.error("Discord login failed", { error: formatError(error) });
        process.exit(1);
    });
}
