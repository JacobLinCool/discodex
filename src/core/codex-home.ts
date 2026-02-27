import { Codex } from "@openai/codex-sdk";
import {
    lstat,
    mkdir,
    readlink,
    rm,
    stat,
    symlink,
    writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isNotFoundError } from "./errors.js";

export type CodexProfileId = "default" | string;
export type ProfileKind = "default" | "user";

export class MissingCodexAuthError extends Error {
    readonly profileId: CodexProfileId;
    readonly profileKind: ProfileKind;
    readonly authPath: string;

    constructor(args: {
        profileId: CodexProfileId;
        profileKind: ProfileKind;
        authPath: string;
        message: string;
    }) {
        super(args.message);
        this.name = "MissingCodexAuthError";
        this.profileId = args.profileId;
        this.profileKind = args.profileKind;
        this.authPath = args.authPath;
    }
}

export type CodexProfileRuntimeConfig = {
    CODEX_BIN: string;
    CODEX_CLI_ENV_BASE: Record<string, string>;
    DISCODEX_MULTI_USER_ENABLED: boolean;
    DISCODEX_USE_SYSTEM_CODEX_HOME: boolean;
    DISCODEX_CODEX_HOME_ROOT: string;
    DISCODEX_CODEX_HOME_SHARED: string[];
};

export interface CodexProfileRuntime {
    resolveProfileId(discordUserId?: string): CodexProfileId;
    getProfileHomePath(profileId: CodexProfileId): string;
    prepareProfileHome(
        profileId: CodexProfileId,
        options?: { requireAuth?: boolean },
    ): Promise<{ codeHomeEnv?: string }>;
    buildCodexEnv(
        profileId: CodexProfileId,
        options?: { requireAuth?: boolean },
    ): Promise<Record<string, string>>;
    getCodexClient(profileId: CodexProfileId): Promise<Codex>;
}

function expandHomePath(rawPath: string) {
    if (rawPath === "~") {
        return homedir();
    }
    if (rawPath.startsWith("~/")) {
        return path.join(homedir(), rawPath.slice(2));
    }
    return rawPath;
}

function normalizeSharedEntry(entry: string) {
    const trimmed = entry.trim();
    if (!trimmed) {
        throw new Error("DISCODEX_CODEX_HOME_SHARED contains empty entry");
    }
    if (trimmed.includes("\\")) {
        throw new Error(`shared entry must use forward slash only: ${trimmed}`);
    }
    if (path.posix.isAbsolute(trimmed) || path.isAbsolute(trimmed)) {
        throw new Error(`shared entry cannot be absolute: ${trimmed}`);
    }

    const normalized = path.posix.normalize(trimmed);
    if (
        normalized === "." ||
        normalized === ".." ||
        normalized.startsWith("../") ||
        normalized.includes("/../")
    ) {
        throw new Error(`shared entry cannot escape profile home: ${trimmed}`);
    }

    return normalized;
}

function dedupeSharedEntries(entries: string[]) {
    const ordered = entries.map((entry) => normalizeSharedEntry(entry));
    return Array.from(new Set(ordered));
}

function isLikelyFileSharedEntry(entry: string) {
    return path.posix.basename(entry).includes(".");
}

export function resolveProfileKind(profileId: CodexProfileId): ProfileKind {
    return profileId === "default" ? "default" : "user";
}

export function createCodexProfileRuntime(
    config: CodexProfileRuntimeConfig,
): CodexProfileRuntime {
    const codexHomeRoot = path.resolve(config.DISCODEX_CODEX_HOME_ROOT);
    const codexHomeBase = config.DISCODEX_USE_SYSTEM_CODEX_HOME
        ? path.resolve(
              expandHomePath(
                  config.CODEX_CLI_ENV_BASE.CODEX_HOME ??
                      path.join(homedir(), ".codex"),
              ),
          )
        : path.resolve(codexHomeRoot, "base");
    const sharedEntries = dedupeSharedEntries(
        config.DISCODEX_CODEX_HOME_SHARED,
    );
    const codexClients = new Map<CodexProfileId, Codex>();
    let localBaseBootstrapPromise: Promise<void> | null = null;

    function resolveProfilePath(profileId: CodexProfileId) {
        if (profileId === "default") {
            return path.join(codexHomeRoot, "default");
        }
        return path.join(codexHomeRoot, "user", profileId);
    }

    async function reconcileSharedEntries(profilePath: string) {
        for (const entry of sharedEntries) {
            const destinationPath = path.join(profilePath, entry);
            const targetPath = path.join(codexHomeBase, entry);

            await rm(destinationPath, { recursive: true, force: true });
            await mkdir(path.dirname(destinationPath), { recursive: true });
            await symlink(targetPath, destinationPath);
        }
    }

    async function bootstrapLocalBaseSharedTargets() {
        await mkdir(codexHomeBase, { recursive: true });

        for (const entry of sharedEntries) {
            const targetPath = path.join(codexHomeBase, entry);

            try {
                await lstat(targetPath);
                continue;
            } catch (error) {
                if (!isNotFoundError(error)) {
                    throw error;
                }
            }

            if (isLikelyFileSharedEntry(entry)) {
                await mkdir(path.dirname(targetPath), { recursive: true });
                await writeFile(targetPath, "", { flag: "a" });
                continue;
            }

            await mkdir(targetPath, { recursive: true });
        }
    }

    async function ensureLocalBaseSharedTargets() {
        if (config.DISCODEX_USE_SYSTEM_CODEX_HOME) {
            return;
        }

        if (!localBaseBootstrapPromise) {
            localBaseBootstrapPromise = bootstrapLocalBaseSharedTargets();
        }

        await localBaseBootstrapPromise;
    }

    async function assertUserAuthFileIsLocal(authPath: string) {
        let authStat: Awaited<ReturnType<typeof lstat>>;
        try {
            authStat = await lstat(authPath);
        } catch (error) {
            if (isNotFoundError(error)) {
                return;
            }
            throw error;
        }

        if (authStat.isFile()) {
            return;
        }

        throw new Error(
            `user profile auth.json must be a local file: ${authPath}`,
        );
    }

    async function assertDefaultAuthFileReady(authPath: string) {
        const linkTarget = await readlink(authPath);
        const resolvedTarget = path.isAbsolute(linkTarget)
            ? linkTarget
            : path.resolve(path.dirname(authPath), linkTarget);

        try {
            const targetStat = await stat(resolvedTarget);
            if (!targetStat.isFile()) {
                throw new Error(
                    `default profile auth target must be a file: ${resolvedTarget}`,
                );
            }
        } catch (error) {
            if (isNotFoundError(error)) {
                throw new MissingCodexAuthError({
                    profileId: "default",
                    profileKind: "default",
                    authPath: resolvedTarget,
                    message: [
                        `Missing Codex auth file for default profile at ${resolvedTarget}.`,
                        "Provide this auth.json or set DISCODEX_USE_SYSTEM_CODEX_HOME=true.",
                    ].join(" "),
                });
            }
            throw error;
        }
    }

    async function assertUserAuthFileReady(
        profileId: CodexProfileId,
        authPath: string,
    ) {
        let authStat: Awaited<ReturnType<typeof lstat>>;
        try {
            authStat = await lstat(authPath);
        } catch (error) {
            if (isNotFoundError(error)) {
                throw new MissingCodexAuthError({
                    profileId,
                    profileKind: "user",
                    authPath,
                    message: [
                        `Missing Codex auth file for user profile ${profileId} at ${authPath}.`,
                        "Each user profile requires a local auth.json file (symlink is not allowed).",
                    ].join(" "),
                });
            }
            throw error;
        }

        if (authStat.isSymbolicLink() || !authStat.isFile()) {
            throw new Error(
                `user profile auth.json must be a local file: ${authPath}`,
            );
        }
    }

    async function validateAuthFile(
        profileId: CodexProfileId,
        profilePath: string,
    ) {
        const authPath = path.join(profilePath, "auth.json");

        if (resolveProfileKind(profileId) === "default") {
            await assertDefaultAuthFileReady(authPath);
            return;
        }

        await assertUserAuthFileReady(profileId, authPath);
    }

    async function reconcileAuthFile(
        profileId: CodexProfileId,
        profilePath: string,
    ) {
        const authPath = path.join(profilePath, "auth.json");

        if (resolveProfileKind(profileId) === "default") {
            const targetPath = path.join(codexHomeBase, "auth.json");
            await rm(authPath, { recursive: true, force: true });
            await symlink(targetPath, authPath);
            return;
        }

        await assertUserAuthFileIsLocal(authPath);
    }

    return {
        resolveProfileId(discordUserId?: string): CodexProfileId {
            if (!config.DISCODEX_MULTI_USER_ENABLED) {
                return "default";
            }

            if (!discordUserId || !/^\d+$/.test(discordUserId)) {
                throw new Error(
                    `invalid discord user id for codex profile: ${discordUserId ?? "(missing)"}`,
                );
            }

            return discordUserId;
        },

        getProfileHomePath(profileId: CodexProfileId) {
            return resolveProfilePath(profileId);
        },

        async prepareProfileHome(
            profileId: CodexProfileId,
            options?: { requireAuth?: boolean },
        ) {
            const requireAuth = options?.requireAuth ?? true;
            if (
                config.DISCODEX_USE_SYSTEM_CODEX_HOME &&
                !config.DISCODEX_MULTI_USER_ENABLED
            ) {
                return { codeHomeEnv: undefined };
            }

            const profilePath = resolveProfilePath(profileId);
            await mkdir(profilePath, { recursive: true });
            await ensureLocalBaseSharedTargets();
            await reconcileSharedEntries(profilePath);
            await reconcileAuthFile(profileId, profilePath);
            if (requireAuth) {
                await validateAuthFile(profileId, profilePath);
            }

            return { codeHomeEnv: profilePath };
        },

        async buildCodexEnv(
            profileId: CodexProfileId,
            options?: { requireAuth?: boolean },
        ) {
            const env = {
                ...config.CODEX_CLI_ENV_BASE,
            };

            const prepared = await this.prepareProfileHome(profileId, options);
            if (prepared.codeHomeEnv) {
                env.CODEX_HOME = prepared.codeHomeEnv;
            } else {
                delete env.CODEX_HOME;
            }

            return env;
        },

        async getCodexClient(profileId: CodexProfileId) {
            const existing = codexClients.get(profileId);
            if (existing) return existing;

            const env = await this.buildCodexEnv(profileId);
            const created = new Codex({
                codexPathOverride: config.CODEX_BIN,
                env,
            });

            codexClients.set(profileId, created);
            return created;
        },
    };
}
