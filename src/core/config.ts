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

const DEFAULT_DISCODEX_CODEX_HOME_SHARED = [
    "log",
    "rules",
    "sessions",
    "shell_snapshots",
    "skills",
    "sqlite",
    "tmp",
    "vendor_imports",
    "worktrees",
    ".codex-global-state.json",
    ".personality_migration",
    "AGENTS.md",
    "config.json",
    "config.toml",
    "history.jsonl",
    "instructions.md",
    "models_cache.json",
    "update-check.json",
    "version.json",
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

const BOOLEAN_TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
const BOOLEAN_FALSE_VALUES = new Set(["0", "false", "no", "off"]);

export function parseBooleanEnvValue(
    value: unknown,
    envName: string,
): boolean | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }

    if (typeof value === "boolean") {
        return value;
    }

    if (typeof value === "number") {
        if (value === 1) return true;
        if (value === 0) return false;
    }

    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (!normalized) {
            return undefined;
        }
        if (BOOLEAN_TRUE_VALUES.has(normalized)) {
            return true;
        }
        if (BOOLEAN_FALSE_VALUES.has(normalized)) {
            return false;
        }
    }

    throw new Error(
        `${envName} must be a boolean value: true/false/1/0/yes/no/on/off`,
    );
}

function booleanEnvSchema(envName: string, defaultValue: boolean) {
    return z.preprocess(
        (value) => parseBooleanEnvValue(value, envName),
        z.boolean().default(defaultValue),
    );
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

function parseCodexHomeSharedEntries(raw?: string): string[] {
    if (!raw) {
        return [...DEFAULT_DISCODEX_CODEX_HOME_SHARED];
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(
            `DISCODEX_CODEX_HOME_SHARED must be a JSON array string: ${reason}`,
        );
    }

    if (!Array.isArray(parsed)) {
        throw new Error(
            "DISCODEX_CODEX_HOME_SHARED must be a JSON array string",
        );
    }

    const normalized = parsed.map((entry, index) => {
        if (typeof entry !== "string") {
            throw new Error(
                `DISCODEX_CODEX_HOME_SHARED entry at index ${index} is not a string`,
            );
        }
        const trimmed = entry.trim();
        if (!trimmed) {
            throw new Error(
                `DISCODEX_CODEX_HOME_SHARED entry at index ${index} is empty`,
            );
        }
        return trimmed;
    });

    if (normalized.length === 0) {
        throw new Error(
            "DISCODEX_CODEX_HOME_SHARED must contain at least one entry",
        );
    }

    return normalized;
}

const envSchema = z.object({
    DISCORD_TOKEN: z.string().min(1, "missing DISCORD_TOKEN"),
    CODEX_BIN: z.string().default("codex"),
    CODEX_ENV_PASSTHROUGH: z.preprocess(optionalString, z.string().optional()),
    LOG_LEVEL: z.enum(WINSTON_LEVELS).default("info"),
    LOG_DIR: z.string().default(path.join(process.cwd(), ".data", "logs")),
    DISCODEX_BOT_WORKSPACE: z.string().default(process.cwd()),
    DISCODEX_WORKSPACE_ROOT: z
        .string()
        .default(path.join(process.cwd(), ".data", "workspaces")),
    DISCODEX_STATE_DB_PATH: z
        .string()
        .default(path.join(process.cwd(), ".data", "discodex-state.sqlite")),
    REPLY_CHUNK_SIZE: z.coerce.number().int().positive().default(1800),
    DISCORD_PROGRESS_UPDATES_ENABLED: booleanEnvSchema(
        "DISCORD_PROGRESS_UPDATES_ENABLED",
        true,
    ),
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
    DISCODEX_CATEGORY_NAME: z.string().default("discodex-projects"),
    DISCODEX_MANAGER_CHANNEL_NAME: z.string().default("discodex-manager"),
    DISCODEX_ADMIN_ROLE_NAME: z.string().default("discodex-admin"),
    DISCODEX_USER_ROLE_NAME: z.string().default("discodex-user"),
    DISCODEX_MULTI_USER_ENABLED: booleanEnvSchema(
        "DISCODEX_MULTI_USER_ENABLED",
        false,
    ),
    DISCODEX_USE_SYSTEM_CODEX_HOME: booleanEnvSchema(
        "DISCODEX_USE_SYSTEM_CODEX_HOME",
        false,
    ),
    DISCODEX_CODEX_HOME_ROOT: z
        .string()
        .default(path.join(process.cwd(), ".data", "codex-home")),
    DISCODEX_CODEX_HOME_SHARED: z.preprocess(
        optionalString,
        z.string().optional(),
    ),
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
    DEFAULT_NETWORK_ACCESS_ENABLED: booleanEnvSchema(
        "DEFAULT_NETWORK_ACCESS_ENABLED",
        false,
    ),
});

const parsedEnv = envSchema.parse(process.env);

export const config = {
    ...parsedEnv,
    DISCODEX_CODEX_HOME_SHARED: parseCodexHomeSharedEntries(
        parsedEnv.DISCODEX_CODEX_HOME_SHARED,
    ),
    CODEX_CLI_ENV_BASE: buildCodexCliEnv(
        process.env,
        parsedEnv.CODEX_ENV_PASSTHROUGH,
    ),
};

export type AppConfig = typeof config;
