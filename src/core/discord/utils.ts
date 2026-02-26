import type { Logger } from "winston";

export function chunkText(input: string, size: number) {
    const text = input.trim();
    if (!text) return ["Discordex 沒有回傳內容。"];

    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += size) {
        chunks.push(text.slice(i, i + size));
    }
    return chunks;
}

function formatError(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

export function createKeyedQueueRunner(logger: Logger) {
    const queueByKey = new Map<string, Promise<void>>();

    return function queueJob(key: string, job: () => Promise<void>) {
        const previous = queueByKey.get(key) ?? Promise.resolve();
        const next = previous
            .then(job)
            .catch((error) => {
                logger.error("Queue job failed", {
                    key,
                    error: formatError(error),
                });
            })
            .finally(() => {
                if (queueByKey.get(key) === next) {
                    queueByKey.delete(key);
                }
            });

        queueByKey.set(key, next);
        return next;
    };
}
