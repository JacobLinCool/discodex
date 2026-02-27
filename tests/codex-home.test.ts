import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
    lstat,
    mkdir,
    readFile,
    readlink,
    symlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
    createCodexProfileRuntime,
    type CodexProfileRuntimeConfig,
} from "../src/core/codex-home.js";
import { resolveManagerAuthorProfileId } from "../src/core/discord/bot-manager.js";
import { resolveRunJobProfileId } from "../src/core/discord/bot.js";

function withTempDir(fn: (root: string) => Promise<void>) {
    const root = mkdtempSync(path.join(tmpdir(), "discodex-codex-home-test-"));
    return fn(root).finally(() => {
        rmSync(root, { recursive: true, force: true });
    });
}

function createRuntimeConfig(
    root: string,
    overrides?: Partial<CodexProfileRuntimeConfig>,
): CodexProfileRuntimeConfig {
    return {
        CODEX_BIN: "codex",
        CODEX_CLI_ENV_BASE: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
        },
        DISCODEX_MULTI_USER_ENABLED: false,
        DISCODEX_USE_SYSTEM_CODEX_HOME: false,
        DISCODEX_CODEX_HOME_ROOT: path.join(root, "codex-home"),
        DISCODEX_CODEX_HOME_SHARED: ["log", "config.json"],
        ...overrides,
    };
}

async function resolveSymlinkTarget(linkPath: string) {
    const raw = await readlink(linkPath);
    return path.resolve(path.dirname(linkPath), raw);
}

test("default profile links shared entries and auth.json", async () => {
    await withTempDir(async (root) => {
        const baseHome = path.join(root, "codex-home", "base");
        await mkdir(baseHome, { recursive: true });
        await writeFile(
            path.join(baseHome, "auth.json"),
            '{"token":"default"}',
        );

        const runtime = createCodexProfileRuntime(createRuntimeConfig(root));
        const prepared = await runtime.prepareProfileHome("default");
        assert.equal(
            prepared.codeHomeEnv,
            path.join(root, "codex-home", "default"),
        );

        const defaultHome = path.join(root, "codex-home", "default");

        const sharedLog = path.join(defaultHome, "log");
        const sharedConfig = path.join(defaultHome, "config.json");
        const authPath = path.join(defaultHome, "auth.json");

        assert.ok((await lstat(sharedLog)).isSymbolicLink());
        assert.ok((await lstat(sharedConfig)).isSymbolicLink());
        assert.ok((await lstat(authPath)).isSymbolicLink());

        assert.equal(
            await resolveSymlinkTarget(sharedLog),
            path.join(baseHome, "log"),
        );
        assert.equal(
            await resolveSymlinkTarget(sharedConfig),
            path.join(baseHome, "config.json"),
        );
        assert.equal(
            await resolveSymlinkTarget(authPath),
            path.join(baseHome, "auth.json"),
        );
    });
});

test("user profile auth symlink is migrated to local file", async () => {
    await withTempDir(async (root) => {
        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_MULTI_USER_ENABLED: true,
            }),
        );

        const baseHome = path.join(root, "codex-home", "base");
        await mkdir(baseHome, { recursive: true });
        await writeFile(
            path.join(baseHome, "auth.json"),
            '{"token":"abc"}',
            "utf8",
        );

        const userHome = path.join(root, "codex-home", "user", "123");
        await mkdir(userHome, { recursive: true });
        await symlink(
            path.join(baseHome, "auth.json"),
            path.join(userHome, "auth.json"),
        );

        await runtime.prepareProfileHome("123");

        const authPath = path.join(userHome, "auth.json");
        const authStat = await lstat(authPath);
        assert.equal(authStat.isSymbolicLink(), false);
        assert.equal(authStat.isFile(), true);
        assert.equal(
            (await readFile(authPath, "utf8")).trim(),
            '{"token":"abc"}',
        );
    });
});

test("system single-user mode does not pass CODEX_HOME", async () => {
    await withTempDir(async (root) => {
        const systemHome = path.join(root, "system-codex-home");
        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_USE_SYSTEM_CODEX_HOME: true,
                DISCODEX_MULTI_USER_ENABLED: false,
                CODEX_CLI_ENV_BASE: {
                    PATH: process.env.PATH ?? "",
                    CODEX_HOME: systemHome,
                },
            }),
        );

        const env = await runtime.buildCodexEnv("default");
        assert.equal("CODEX_HOME" in env, false);
    });
});

test("system multi-user mode uses profile home and links shared entries to system base", async () => {
    await withTempDir(async (root) => {
        const systemHome = path.join(root, "system-codex-home");
        const userHome = path.join(root, "codex-home", "user", "123");
        await mkdir(userHome, { recursive: true });
        await writeFile(path.join(userHome, "auth.json"), '{"token":"u"}');

        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_USE_SYSTEM_CODEX_HOME: true,
                DISCODEX_MULTI_USER_ENABLED: true,
                DISCODEX_CODEX_HOME_SHARED: ["log"],
                CODEX_CLI_ENV_BASE: {
                    PATH: process.env.PATH ?? "",
                    CODEX_HOME: systemHome,
                },
            }),
        );

        const env = await runtime.buildCodexEnv("123");
        const expectedHome = userHome;
        assert.equal(env.CODEX_HOME, expectedHome);

        const sharedPath = path.join(expectedHome, "log");
        assert.ok((await lstat(sharedPath)).isSymbolicLink());
        assert.equal(
            await resolveSymlinkTarget(sharedPath),
            path.join(systemHome, "log"),
        );
    });
});

test("shared entry conflict is force replaced with symlink", async () => {
    await withTempDir(async (root) => {
        const baseHome = path.join(root, "codex-home", "base");
        await mkdir(baseHome, { recursive: true });
        await writeFile(
            path.join(baseHome, "auth.json"),
            '{"token":"default"}',
        );

        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_CODEX_HOME_SHARED: ["log"],
            }),
        );

        const defaultHome = path.join(root, "codex-home", "default");
        await mkdir(defaultHome, { recursive: true });
        writeFileSync(path.join(defaultHome, "log"), "legacy");

        await runtime.prepareProfileHome("default");
        assert.ok(
            (await lstat(path.join(defaultHome, "log"))).isSymbolicLink(),
        );
    });
});

test("invalid shared entries are rejected", () => {
    assert.throws(() => {
        createCodexProfileRuntime(
            createRuntimeConfig(path.join(tmpdir(), "discodex-invalid"), {
                DISCODEX_CODEX_HOME_SHARED: ["../escape"],
            }),
        );
    });

    assert.throws(() => {
        createCodexProfileRuntime(
            createRuntimeConfig(path.join(tmpdir(), "discodex-invalid2"), {
                DISCODEX_CODEX_HOME_SHARED: ["/absolute"],
            }),
        );
    });
});

test("profile id resolution enforces numeric user ids in multi-user mode", () => {
    const single = createCodexProfileRuntime(
        createRuntimeConfig(path.join(tmpdir(), "discodex-profile-single")),
    );
    assert.equal(single.resolveProfileId(), "default");
    assert.equal(single.resolveProfileId("abc"), "default");

    const multi = createCodexProfileRuntime(
        createRuntimeConfig(path.join(tmpdir(), "discodex-profile-multi"), {
            DISCODEX_MULTI_USER_ENABLED: true,
        }),
    );
    assert.equal(multi.resolveProfileId("123456"), "123456");
    assert.throws(() => multi.resolveProfileId());
    assert.throws(() => multi.resolveProfileId("abc"));
});

test("codex client is cached per profile", async () => {
    await withTempDir(async (root) => {
        const baseHome = path.join(root, "codex-home", "base");
        await mkdir(baseHome, { recursive: true });
        await writeFile(
            path.join(baseHome, "auth.json"),
            '{"token":"default"}',
        );

        const runtime = createCodexProfileRuntime(createRuntimeConfig(root));
        const first = await runtime.getCodexClient("default");
        const second = await runtime.getCodexClient("default");
        assert.equal(first, second);
    });
});

test("local base mode bootstraps missing shared targets", async () => {
    await withTempDir(async (root) => {
        const runtime = createCodexProfileRuntime(createRuntimeConfig(root));
        const baseHome = path.join(root, "codex-home", "base");
        await mkdir(baseHome, { recursive: true });
        await writeFile(
            path.join(baseHome, "auth.json"),
            '{"token":"default"}',
        );

        await runtime.prepareProfileHome("default");

        const logTarget = path.join(baseHome, "log");
        const configTarget = path.join(baseHome, "config.json");

        const logStat = await lstat(logTarget);
        const configStat = await lstat(configTarget);
        assert.equal(logStat.isDirectory(), true);
        assert.equal(configStat.isFile(), true);
    });
});

test("missing user auth file returns actionable error", async () => {
    await withTempDir(async (root) => {
        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_MULTI_USER_ENABLED: true,
            }),
        );

        await assert.rejects(
            runtime.prepareProfileHome("123"),
            /Missing Codex auth file for user profile 123/,
        );

        const env = await runtime.buildCodexEnv("123", {
            requireAuth: false,
        });
        assert.equal(
            env.CODEX_HOME,
            path.join(root, "codex-home", "user", "123"),
        );
    });
});

test("getProfileHomePath returns deterministic profile directories", async () => {
    await withTempDir(async (root) => {
        const runtime = createCodexProfileRuntime(
            createRuntimeConfig(root, {
                DISCODEX_MULTI_USER_ENABLED: true,
            }),
        );

        assert.equal(
            runtime.getProfileHomePath("default"),
            path.join(root, "codex-home", "default"),
        );
        assert.equal(
            runtime.getProfileHomePath("123"),
            path.join(root, "codex-home", "user", "123"),
        );
    });
});

test("bot and manager routing helpers pass author id to profile resolver", () => {
    const calls: string[] = [];
    const runtime = {
        resolveProfileId: (id?: string) => {
            calls.push(`bot:${id ?? ""}`);
            return id ?? "default";
        },
    };

    const managerResolver = {
        getProfileIdForDiscordUser: (id?: string) => {
            calls.push(`manager:${id ?? ""}`);
            return id ?? "default";
        },
    };

    assert.equal(resolveRunJobProfileId(runtime, "42"), "42");
    assert.equal(resolveManagerAuthorProfileId(managerResolver, "99"), "99");
    assert.deepEqual(calls, ["bot:42", "manager:99"]);
});
