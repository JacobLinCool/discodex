import { config as loadEnv } from "dotenv";
import path from "node:path";
import { z } from "zod";
import { buildApplicationCommands } from "../src/core/discord/commands.js";
import { BotStateStore } from "../src/core/storage/state.js";

loadEnv();

const envSchema = z.object({
    DISCODEX_STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "discodex-state.sqlite")),
});

async function main() {
    const { DISCODEX_STATE_DB_PATH } = envSchema.parse(process.env);

    const store = new BotStateStore(DISCODEX_STATE_DB_PATH);
    try {
        const commands = buildApplicationCommands();
        if (commands.length === 0) {
            throw new Error("no slash commands registered");
        }

        const summary = await store.getRunJobStatusSummary();
        if (
            !Number.isInteger(summary.pending) ||
            !Number.isInteger(summary.processing) ||
            !Number.isInteger(summary.done) ||
            !Number.isInteger(summary.failed)
        ) {
            throw new Error("invalid run job summary");
        }

        console.log("healthcheck ok");
    } finally {
        await store.close();
    }
}

main().catch((error) => {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(reason);
    process.exit(1);
});
