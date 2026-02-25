import { config as loadEnv } from "dotenv";
import path from "node:path";
import { z } from "zod";

loadEnv();

const WINSTON_LEVELS = [
    "error",
    "warn",
    "info",
    "http",
    "verbose",
    "debug",
    "silly",
] as const;

const envSchema = z.object({
    DISCORD_TOKEN: z.string().min(1, "missing DISCORD_TOKEN"),
    DISCORD_OWNER_ID: z.string().min(1, "missing DISCORD_OWNER_ID"),
    CODEX_BIN: z.string().default("codex"),
    LOG_LEVEL: z.enum(WINSTON_LEVELS).default("info"),
    LOG_DIR: z.string().default(path.join(process.cwd(), ".data", "logs")),
    BOT_WORKSPACES: z
        .string()
        .default(process.cwd())
        .transform((value) => value.split(",")[0]?.trim() || process.cwd()),
    STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "codex-state.sqlite")),
    REPLY_CHUNK_SIZE: z.coerce.number().int().positive().default(1800),
    PROCESSING_STALE_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(30 * 60 * 1000),
});

export const config = envSchema.parse(process.env);

export type AppConfig = typeof config;
