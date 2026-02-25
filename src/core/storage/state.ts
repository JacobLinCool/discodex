import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ALLOWED_STATUSES = ["pending", "processing", "done", "failed"] as const;

export type JobStatus = (typeof ALLOWED_STATUSES)[number];

export interface CodexThreadState {
    threadId: string;
    lastUpdatedAt: number;
}

export interface QueuedMessage {
    id: number;
    messageId: string;
    channelId: string;
    authorId: string;
    status: JobStatus;
    createdAt: number;
    updatedAt: number;
    startedAt: number | null;
    finishedAt: number | null;
    attemptCount: number;
    replyMessageIds: string[];
    errorMessage: string | null;
}

export interface QueuedMessageInput {
    messageId: string;
    channelId: string;
    authorId: string;
}

type DbQueuedMessageRow = {
    id: number;
    message_id: string;
    channel_id: string;
    author_id: string;
    status: string;
    created_at: number;
    updated_at: number;
    started_at: number | null;
    finished_at: number | null;
    attempt_count: number;
    reply_message_ids: string | null;
    error_message: string | null;
};

function parseReplyMessageIds(value: string | null): string[] {
    if (!value) return [];
    try {
        const parsed = JSON.parse(value) as unknown;
        return Array.isArray(parsed)
            ? parsed.filter(
                  (entry): entry is string => typeof entry === "string",
              )
            : [];
    } catch {
        return [];
    }
}

function toQueuedMessage(row: DbQueuedMessageRow): QueuedMessage {
    return {
        id: row.id,
        messageId: row.message_id,
        channelId: row.channel_id,
        authorId: row.author_id,
        status: row.status as JobStatus,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        attemptCount: row.attempt_count,
        replyMessageIds: parseReplyMessageIds(row.reply_message_ids),
        errorMessage: row.error_message,
    };
}

function isJobStatus(value: string): value is JobStatus {
    return (ALLOWED_STATUSES as readonly string[]).includes(value);
}

export class BotStateStore {
    private readonly db: Database.Database;

    constructor(dbPath: string) {
        const dbDir = path.dirname(dbPath);
        if (dbDir && dbDir !== ".") {
            mkdirSync(dbDir, { recursive: true });
        }

        this.db = new Database(dbPath);
        this.db.pragma("journal_mode = WAL");
        this.migrate();
    }

    close() {
        this.db.close();
    }

    getCodexThreadState() {
        const row = this.db
            .prepare(
                `
            SELECT thread_id, last_updated_at
            FROM codex_thread_state
            WHERE id = 1
        `,
            )
            .get() as
            | { thread_id: string; last_updated_at: number }
            | undefined;

        if (!row) return undefined;
        return {
            threadId: row.thread_id,
            lastUpdatedAt: row.last_updated_at,
        } as CodexThreadState;
    }

    setCodexThreadState(threadId: string) {
        const now = Date.now();
        this.db
            .prepare(
                `
            INSERT INTO codex_thread_state (id, thread_id, last_updated_at)
            VALUES (1, ?, ?)
            ON CONFLICT (id) DO UPDATE SET
                thread_id = excluded.thread_id,
                last_updated_at = excluded.last_updated_at
        `,
            )
            .run(threadId, now);
    }

    getQueuedMessage(messageId: string): QueuedMessage | undefined {
        const row = this.db
            .prepare(
                `
            SELECT
                id,
                message_id,
                channel_id,
                author_id,
                status,
                created_at,
                updated_at,
                started_at,
                finished_at,
                attempt_count,
                reply_message_ids,
                error_message
            FROM message_jobs
            WHERE message_id = ?
        `,
            )
            .get(messageId) as DbQueuedMessageRow | undefined;

        if (!row) return undefined;
        if (!isJobStatus(row.status)) return undefined;
        return toQueuedMessage(row);
    }

    addOrUpdateQueuedMessage(input: QueuedMessageInput): QueuedMessage {
        const now = Date.now();
        const existing = this.getQueuedMessage(input.messageId);

        if (existing && existing.status === "done") {
            return existing;
        }

        if (existing) {
            this.db
                .prepare(
                    `
                UPDATE message_jobs
                SET
                    channel_id = ?,
                    author_id = ?,
                    status = CASE
                        WHEN status = 'done' THEN 'done'
                        ELSE 'pending'
                    END,
                    updated_at = ?,
                    error_message = NULL,
                    started_at = NULL
                WHERE message_id = ?
            `,
                )
                .run(input.channelId, input.authorId, now, input.messageId);

            const updated = this.getQueuedMessage(input.messageId);
            if (updated) return updated;
        }

        this.db
            .prepare(
                `
            INSERT INTO message_jobs (
                message_id,
                channel_id,
                author_id,
                status,
                created_at,
                updated_at,
                attempt_count
            )
            VALUES (?, ?, ?, 'pending', ?, ?, 0)
        `,
            )
            .run(input.messageId, input.channelId, input.authorId, now, now);

        const inserted = this.getQueuedMessage(input.messageId);
        if (inserted) return inserted;
        throw new Error("failed to persist message job");
    }

    markMessageProcessing(messageId: string): QueuedMessage | undefined {
        const now = Date.now();
        this.db
            .prepare(
                `
            UPDATE message_jobs
            SET
                status = 'processing',
                updated_at = ?,
                started_at = ?,
                attempt_count = attempt_count + 1,
                error_message = NULL
            WHERE message_id = ?
        `,
            )
            .run(now, now, messageId);
        return this.getQueuedMessage(messageId);
    }

    markMessageDone(messageId: string, replyMessageIds: string[]) {
        const now = Date.now();
        this.db
            .prepare(
                `
            UPDATE message_jobs
            SET
                status = 'done',
                updated_at = ?,
                finished_at = ?,
                reply_message_ids = ?,
                error_message = NULL
            WHERE message_id = ?
        `,
            )
            .run(now, now, JSON.stringify(replyMessageIds), messageId);
    }

    markMessageFailed(messageId: string, errorMessage: string) {
        const now = Date.now();
        this.db
            .prepare(
                `
            UPDATE message_jobs
            SET
                status = 'failed',
                updated_at = ?,
                error_message = ?,
                finished_at = ?
            WHERE message_id = ?
        `,
            )
            .run(now, errorMessage, now, messageId);
    }

    recoverStaleProcessingJobs(maxAgeMs: number) {
        const now = Date.now();
        const threshold = now - maxAgeMs;
        this.db
            .prepare(
                `
            UPDATE message_jobs
            SET
                status = 'pending',
                updated_at = ?,
                started_at = NULL,
                error_message = 'Recovered from restart'
            WHERE status = 'processing'
                AND started_at IS NOT NULL
                AND started_at < ?
        `,
            )
            .run(now, threshold);
    }

    getJobsByStatuses(
        statuses: JobStatus[],
        options?: { limit?: number },
    ): QueuedMessage[] {
        if (statuses.length === 0) return [];

        const placeholders = statuses.map(() => "?").join(",");
        const limit =
            typeof options?.limit === "number" && options.limit > 0
                ? options.limit
                : 100;

        const rows = this.db
            .prepare(
                `
            SELECT
                id,
                message_id,
                channel_id,
                author_id,
                status,
                created_at,
                updated_at,
                started_at,
                finished_at,
                attempt_count,
                reply_message_ids,
                error_message
            FROM message_jobs
            WHERE status IN (${placeholders})
            ORDER BY created_at ASC
            LIMIT ?
        `,
            )
            .all([...statuses, limit]) as DbQueuedMessageRow[];

        return rows
            .map((row) => {
                if (!isJobStatus(row.status)) return undefined;
                return toQueuedMessage(row);
            })
            .filter((job): job is QueuedMessage => Boolean(job));
    }

    getJobStatusSummary() {
        const rows = this.db
            .prepare(
                `
            SELECT status, COUNT(*) as count
            FROM message_jobs
            GROUP BY status
        `,
            )
            .all() as Array<{ status: string; count: number }>;

        const summary: Record<JobStatus, number> = {
            pending: 0,
            processing: 0,
            done: 0,
            failed: 0,
        };
        for (const row of rows) {
            if (isJobStatus(row.status)) summary[row.status] = row.count;
        }
        return summary;
    }

    getRecentJobs(limit = 20): QueuedMessage[] {
        const rows = this.db
            .prepare(
                `
            SELECT
                id,
                message_id,
                channel_id,
                author_id,
                status,
                created_at,
                updated_at,
                started_at,
                finished_at,
                attempt_count,
                reply_message_ids,
                error_message
            FROM message_jobs
            ORDER BY updated_at DESC
            LIMIT ?
        `,
            )
            .all(limit) as DbQueuedMessageRow[];

        return rows
            .map((row) => {
                if (!isJobStatus(row.status)) return undefined;
                return toQueuedMessage(row);
            })
            .filter((job): job is QueuedMessage => Boolean(job));
    }

    private migrate() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS codex_thread_state (
                id INTEGER PRIMARY KEY CHECK(id = 1),
                thread_id TEXT NOT NULL,
                last_updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS message_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                message_id TEXT NOT NULL UNIQUE,
                channel_id TEXT NOT NULL,
                author_id TEXT NOT NULL,
                status TEXT NOT NULL CHECK (
                    status IN ('pending', 'processing', 'done', 'failed')
                ),
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                started_at INTEGER,
                finished_at INTEGER,
                attempt_count INTEGER NOT NULL DEFAULT 0,
                reply_message_ids TEXT,
                error_message TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_message_jobs_status_created_at
                ON message_jobs (status, created_at);
        `);
    }
}
