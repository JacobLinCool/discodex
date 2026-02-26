import { config as loadEnv } from "dotenv";
import path from "node:path";
import { z } from "zod";
import {
    APPROVAL_POLICY_VALUES,
    REASONING_EFFORT_VALUES,
    SANDBOX_MODE_VALUES,
    WEB_SEARCH_MODE_VALUES,
} from "./codex-options.js";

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

const CODEX_ENV_BASE_ALLOWLIST = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "COLORTERM",
    "NO_COLOR",
    "FORCE_COLOR",
    "CI",
    "CODEX_HOME",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "SSH_AUTH_SOCK",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
] as const;

function optionalString(value: string | undefined) {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

function parseCsvList(value: string | undefined): string[] {
    if (!value) return [];
    return value
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
}

function buildCodexCliEnv(
    source: NodeJS.ProcessEnv,
    extraKeysCsv?: string,
): Record<string, string> {
    const result: Record<string, string> = {};
    const keys = new Set<string>(CODEX_ENV_BASE_ALLOWLIST);

    for (const key of parseCsvList(extraKeysCsv)) {
        keys.add(key);
    }

    for (const key of keys) {
        const value = source[key];
        if (typeof value === "string" && value.length > 0) {
            result[key] = value;
        }
    }

    return result;
}

const envSchema = z.object({
    DISCORD_TOKEN: z.string().min(1, "missing DISCORD_TOKEN"),
    CODEX_BIN: z.string().default("codex"),
    CODEX_ENV_PASSTHROUGH: z.preprocess(optionalString, z.string().optional()),
    LOG_LEVEL: z.enum(WINSTON_LEVELS).default("info"),
    LOG_DIR: z.string().default(path.join(process.cwd(), ".data", "logs")),
    BOT_WORKSPACES: z.string().default(process.cwd()),
    STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "discordex-state.sqlite")),
    REPLY_CHUNK_SIZE: z.coerce.number().int().positive().default(1800),
    DISCORD_PROGRESS_UPDATES_ENABLED: z.coerce.boolean().default(true),
    DISCORD_PROGRESS_UPDATE_INTERVAL_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(2500),
    DISCORD_PROGRESS_MAX_RECENT_EVENTS: z.coerce
        .number()
        .int()
        .positive()
        .max(20)
        .default(8),
    DISCORD_REPLY_SEND_INTERVAL_MS: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(300),
    PROCESSING_STALE_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(30 * 60 * 1000),
    DISCORDEX_CATEGORY_NAME: z.string().default("discordex-projects"),
    DISCORDEX_MANAGER_CHANNEL_NAME: z.string().default("discordex-manager"),
    DISCORDEX_ADMIN_ROLE_NAME: z.string().default("discordex-admin"),
    DISCORDEX_USER_ROLE_NAME: z.string().default("discordex-user"),
    MANAGER_ACTION_EXPIRES_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(10 * 60 * 1000),
    DISCORD_UNAUTHORIZED_NOTICE_DELETE_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(12_000),
    DISCORD_UNAUTHORIZED_NOTICE_COOLDOWN_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(30_000),
    DEFAULT_MODEL: z.preprocess(optionalString, z.string().optional()),
    DEFAULT_REASONING_EFFORT: z.preprocess(
        optionalString,
        z.enum(REASONING_EFFORT_VALUES).optional(),
    ),
    DEFAULT_APPROVAL_POLICY: z.preprocess(
        optionalString,
        z.enum(APPROVAL_POLICY_VALUES).optional(),
    ),
    DEFAULT_SANDBOX_MODE: z.preprocess(
        optionalString,
        z.enum(SANDBOX_MODE_VALUES).optional(),
    ),
    DEFAULT_WEB_SEARCH_MODE: z.preprocess(
        optionalString,
        z.enum(WEB_SEARCH_MODE_VALUES).optional(),
    ),
    DEFAULT_NETWORK_ACCESS_ENABLED: z.coerce.boolean().default(false),
});

const parsedEnv = envSchema.parse(process.env);

export const config = {
    ...parsedEnv,
    CODEX_CLI_ENV: buildCodexCliEnv(
        process.env,
        parsedEnv.CODEX_ENV_PASSTHROUGH,
    ),
};

export type AppConfig = typeof config;
