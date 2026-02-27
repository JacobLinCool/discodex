import { config as loadEnv } from "dotenv";
import path from "node:path";
import { z } from "zod";
import { BotStateStore, type RunJobStatus } from "../src/core/storage/state.js";

loadEnv();

const envSchema = z.object({
    DISCODEX_STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "discodex-state.sqlite")),
});

type InspectOptions = {
    dbPath: string;
    status: RunJobStatus[];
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

    const allowedStatuses: RunJobStatus[] = [
        "pending",
        "processing",
        "done",
        "failed",
    ];

    const statusArg = getArg("--status", "-s");
    const parsedStatus =
        statusArg
            ?.split(",")
            .map((item) => item.trim())
            .filter((item): item is RunJobStatus =>
                allowedStatuses.includes(item as RunJobStatus),
            ) ?? [];

    const dbPath =
        getArg("--db", "-d") ?? envSchema.parse(process.env).DISCODEX_STATE_DB_PATH;

    const limitArg = Number(getArg("--limit", "-l") ?? 30);
    const limit = Number.isFinite(limitArg)
        ? Math.max(1, Math.floor(limitArg))
        : 30;

    return {
        dbPath,
        status: parsedStatus.length > 0 ? parsedStatus : allowedStatuses,
        limit,
        json: argv.includes("--json"),
    };
}

function truncate(text: string, max = 120) {
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

async function main() {
    const options = parseArgs();
    const store = new BotStateStore(options.dbPath);

    try {
        const summary = await store.getRunJobStatusSummary();
        const jobs = await store.listRunJobsByStatuses(options.status, {
            limit: options.limit,
        });

        if (options.json) {
            console.log(
                JSON.stringify(
                    {
                        dbPath: options.dbPath,
                        summary,
                        jobs,
                    },
                    null,
                    2,
                ),
            );
            return;
        }

        console.log(`database: ${options.dbPath}`);
        console.log(
            `summary: pending=${summary.pending}, processing=${summary.processing}, done=${summary.done}, failed=${summary.failed}`,
        );
        console.log(`jobs (${jobs.length}):`);

        for (const job of jobs) {
            console.log(
                [
                    `${job.id}`,
                    job.status,
                    `message=${job.messageId}`,
                    `thread=${job.discordThreadId}`,
                    `attempt=${job.attemptCount}`,
                    truncate(new Date(job.updatedAt).toISOString()),
                    `error=${truncate(job.errorMessage ?? "-")}`,
                ].join("\t"),
            );
        }
    } finally {
        await store.close();
    }
}

main().catch((error) => {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(reason);
    process.exit(1);
});
