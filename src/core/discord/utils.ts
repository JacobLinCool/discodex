import type { Logger } from "winston";

export function chunkText(input: string, size: number) {
    const text = input.trim();
    if (!text) return ["Codex 沒有回傳內容。"];
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += size) {
        chunks.push(text.slice(i, i + size));
    }
    return chunks;
}

function formatError(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

export function createQueueRunner(logger: Logger) {
    let queue: Promise<void> = Promise.resolve();

    return function queueJob(job: () => Promise<void>) {
        queue = queue.then(job).catch((error) => {
            logger.error("Queue job failed", { error: formatError(error) });
        });
        return queue;
    };
}
