import type { Input, UserInput } from "@openai/codex-sdk";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Logger } from "winston";

const ATTACHMENT_DOWNLOAD_TIMEOUT_MS = 30_000;

export type SourceAttachment = {
    id: string;
    url: string;
    name: string | null;
    contentType: string | null;
    size: number;
};

export type DownloadedAttachment = {
    id: string;
    originalName: string | null;
    contentType: string | null;
    size: number;
    localPath: string;
};

export type DownloadAttachmentsInput = {
    messageId: string;
    attachments: SourceAttachment[];
    tempRootDir: string;
    logger: Logger;
};

export type DownloadAttachmentsResult = {
    items: DownloadedAttachment[];
    cleanup: () => Promise<void>;
};

const IMAGE_FILE_EXTENSIONS = new Set([
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".bmp",
    ".tif",
    ".tiff",
    ".avif",
]);

function sanitizeFilename(input: string) {
    const normalized = input
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/_+/g, "_")
        .replace(/^[_\.]+|[_\.]+$/g, "");
    if (!normalized) return "attachment";
    return normalized.slice(0, 120);
}

function inferAttachmentFilename(attachment: SourceAttachment, index: number) {
    const fallback = `attachment-${index + 1}`;
    if (attachment.name && attachment.name.trim()) {
        return sanitizeFilename(attachment.name.trim());
    }

    try {
        const parsed = new URL(attachment.url);
        const basename = path.basename(parsed.pathname);
        if (basename && basename !== "/") {
            return sanitizeFilename(decodeURIComponent(basename));
        }
    } catch {
        return fallback;
    }

    return fallback;
}

async function downloadOneAttachment(
    attachment: SourceAttachment,
    filePath: string,
): Promise<void> {
    const response = await fetch(attachment.url, {
        signal: AbortSignal.timeout(ATTACHMENT_DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
        throw new Error(
            `Failed to download attachment ${attachment.id}: HTTP ${response.status}`,
        );
    }
    if (!response.body) {
        throw new Error(
            `Failed to download attachment ${attachment.id}: empty response body`,
        );
    }

    await pipeline(
        Readable.fromWeb(response.body as unknown as NodeReadableStream),
        createWriteStream(filePath),
    );
}

export async function downloadMessageAttachments(
    input: DownloadAttachmentsInput,
): Promise<DownloadAttachmentsResult> {
    if (input.attachments.length === 0) {
        return {
            items: [],
            cleanup: async () => undefined,
        };
    }

    await mkdir(input.tempRootDir, { recursive: true });
    const tempDir = await mkdtemp(
        path.join(input.tempRootDir, `discord-message-${input.messageId}-`),
    );

    const items: DownloadedAttachment[] = [];
    try {
        for (let index = 0; index < input.attachments.length; index += 1) {
            const attachment = input.attachments[index];
            const filename = inferAttachmentFilename(attachment, index);
            const savedFilename = `${String(index + 1).padStart(2, "0")}-${filename}`;
            const localPath = path.join(tempDir, savedFilename);

            input.logger.info("Downloading attachment", {
                messageId: input.messageId,
                attachmentId: attachment.id,
                filename: savedFilename,
                size: attachment.size,
                contentType: attachment.contentType,
            });

            await downloadOneAttachment(attachment, localPath);
            items.push({
                id: attachment.id,
                originalName: attachment.name,
                contentType: attachment.contentType,
                size: attachment.size,
                localPath,
            });
        }
    } catch (error) {
        await rm(tempDir, { recursive: true, force: true });
        throw error;
    }

    return {
        items,
        cleanup: async () => {
            await rm(tempDir, { recursive: true, force: true });
        },
    };
}

function formatAttachmentSummaryLine(
    attachment: DownloadedAttachment,
    index: number,
) {
    const name = attachment.originalName ?? `attachment-${index + 1}`;
    const contentType = attachment.contentType ?? "unknown";
    return `${index + 1}. name=${name}; type=${contentType}; size=${attachment.size}; path=${attachment.localPath}`;
}

function isImageAttachment(attachment: DownloadedAttachment) {
    const normalizedContentType = attachment.contentType
        ?.split(";")[0]
        ?.trim()
        ?.toLowerCase();
    if (normalizedContentType?.startsWith("image/")) {
        return true;
    }

    const fallbackFilename =
        attachment.originalName ?? path.basename(attachment.localPath);
    const extension = path.extname(fallbackFilename).trim().toLowerCase();
    return IMAGE_FILE_EXTENSIONS.has(extension);
}

export function buildInputWithAttachments(
    messageContent: string,
    attachments: DownloadedAttachment[],
): Input | null {
    const sections: string[] = [];
    const content = messageContent.trim();
    if (content) {
        sections.push(content);
    }

    const imageInputs: UserInput[] = [];
    const nonImageLines: string[] = [];
    for (let index = 0; index < attachments.length; index += 1) {
        const attachment = attachments[index];
        if (isImageAttachment(attachment)) {
            imageInputs.push({
                type: "local_image",
                path: attachment.localPath,
            });
            continue;
        }
        nonImageLines.push(formatAttachmentSummaryLine(attachment, index));
    }

    if (nonImageLines.length > 0) {
        sections.push(
            [
                "The user provided non-image attachments. They are downloaded locally and available at these absolute paths:",
                ...nonImageLines,
            ].join("\n"),
        );
    }

    const textInput = sections.join("\n\n").trim();
    if (imageInputs.length === 0) {
        return textInput.length > 0 ? textInput : null;
    }
    if (textInput.length === 0) {
        return imageInputs;
    }
    return [{ type: "text", text: textInput }, ...imageInputs];
}
