import { config as loadEnv } from "dotenv";
import path from "node:path";
import { z } from "zod";
import { BotStateStore, type JobStatus } from "../src/core/storage/state.js";

loadEnv();

const envSchema = z.object({
    STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "codex-state.sqlite")),
});

type InspectOptions = {
    dbPath: string;
    status: JobStatus[];
    limit: number;
    json: boolean;
};

function parseArgs(): InspectOptions {
    const argv = process.argv.slice(2);
    if (argv.includes("--help") || argv.includes("-h")) {
        console.log(
            `
Usage:
  pnpm db:inspect [--db <path>] [--status <list>] [--limit <n>] [--json]

Options:
  --db, -d       SQLite file path
  --status, -s   Comma-separated statuses: pending,processing,done,failed
  --limit, -l    Max rows to show
  --json         Output JSON
        `.trim(),
        );
        process.exit(0);
    }
    const getArg = (name: string, alias?: string) => {
        const idx = argv.findIndex(
            (value) => value === name || (alias && value === alias),
        );
        return idx >= 0 ? argv[idx + 1] : undefined;
    };

    const statusArg = getArg("--status", "-s");
    const allStatuses: JobStatus[] = [
        "pending",
        "processing",
        "done",
        "failed",
    ];
    const parsedStatus =
        statusArg
            ?.split(",")
            .map((item) => item.trim())
            .filter((item): item is JobStatus =>
                allStatuses.includes(item as JobStatus),
            ) ?? [];
    const status = parsedStatus.length > 0 ? parsedStatus : allStatuses;
    const dbArg =
        getArg("--db", "-d") ?? envSchema.parse(process.env).STATE_DB_PATH;
    const limitArg = getArg("--limit", "-l");
    const limit = limitArg ? Number(limitArg) : 30;
    const json = argv.includes("--json");
    return {
        dbPath: dbArg,
        status,
        limit: Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 30,
        json,
    };
}

function truncate(text: string, max = 120) {
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function main() {
    const options = parseArgs();
    const store = new BotStateStore(options.dbPath);
    try {
        const state = store.getCodexThreadState();
        const summary = store.getJobStatusSummary();
        const jobs = store.getJobsByStatuses(options.status, {
            limit: options.limit,
        });
        const recent = store.getRecentJobs(Math.min(options.limit, 20));

        if (options.json) {
            console.log(
                JSON.stringify(
                    {
                        dbPath: options.dbPath,
                        codexThread: state ?? null,
                        summary,
                        jobs,
                        recent,
                    },
                    null,
                    2,
                ),
            );
            return;
        }

        console.log(`database: ${options.dbPath}`);
        console.log(`codex thread: ${state ? state.threadId : "none"}`);
        if (state) {
            console.log(
                `codex last update: ${new Date(state.lastUpdatedAt).toISOString()}`,
            );
        }

        console.log(
            `summary: pending=${summary.pending}, processing=${summary.processing}, done=${summary.done}, failed=${summary.failed}`,
        );
        console.log(
            `jobs (${jobs.length} / status=${options.status.join(",")}):`,
        );
        for (const job of jobs) {
            const updated = new Date(job.updatedAt).toISOString();
            const updatedText = truncate(updated);
            console.log(
                `${job.id}\t${job.status}\t${job.messageId}\tatt=${job.attemptCount}\t${updatedText}\tchannel=${job.channelId}\tauthor=${job.authorId}`,
            );
        }
        console.log(`recent updates (${recent.length}):`);
        for (const job of recent) {
            console.log(
                `${new Date(job.updatedAt).toISOString()} ${job.status.padEnd(10)} ${job.messageId}`,
            );
        }
    } finally {
        store.close();
    }
}

main();
