import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { execaSync } from "execa";
import { BotStateStore } from "../src/core/storage/state.js";

function toSqliteDatasourceUrl(dbPath: string) {
    const resolved = path.resolve(dbPath).replace(/\\/g, "/");
    if (resolved.startsWith("/")) {
        return `file:${resolved}`;
    }
    return `file:/${resolved}`;
}

function applyMigrations(dbPath: string) {
    execaSync("pnpm", ["run", "prisma:migrate:deploy"], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            DATABASE_URL: toSqliteDatasourceUrl(dbPath),
        },
    });
}

async function withStore(fn: (store: BotStateStore) => Promise<void>) {
    const root = mkdtempSync(path.join(tmpdir(), "discodex-test-"));
    const dbPath = path.join(root, "state.sqlite");
    applyMigrations(dbPath);
    const store = new BotStateStore(dbPath);

    try {
        await fn(store);
    } finally {
        await store.close();
        rmSync(root, { recursive: true, force: true });
    }
}

test("upserts guild installation and toggles manager debug", async () => {
    await withStore(async (store) => {
        const installation = await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });

        assert.equal(installation.guildId, "guild-1");
        assert.equal(installation.categoryId, "cat-1");
        assert.equal(installation.managerChannelId, "mgr-1");
        assert.equal(installation.managerDebugEnabled, false);
        assert.equal(installation.adminRoleId, "role-admin");
        assert.equal(installation.userRoleId, "role-user");

        await store.setGuildManagerDebugEnabled("guild-1", true);
        await store.setGuildManagerCodexThreadId("guild-1", "thread-xyz");

        const updated = await store.getGuildInstallation("guild-1");
        assert.ok(updated);
        assert.equal(updated.managerDebugEnabled, true);
        assert.equal(updated.managerCodexThreadId, "thread-xyz");

        const remapped = await store.setGuildRoleMapping({
            guildId: "guild-1",
            adminRoleId: "role-admin-2",
        });
        assert.equal(remapped.adminRoleId, "role-admin-2");
        assert.equal(remapped.userRoleId, "role-user");
    });
});

test("creates project and auto-creates thread settings", async () => {
    await withStore(async (store) => {
        await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });

        const project = await store.createProject({
            guildId: "guild-1",
            channelId: "project-chan-1",
            name: "API",
            slug: "api",
            workspacePath: "/tmp/api",
            createdBy: "user-1",
            defaultNetworkAccessEnabled: true,
        });

        const projectThread = await store.ensureProjectThread({
            discordThreadId: "thread-1",
            guildId: "guild-1",
            projectId: project.id,
            parentChannelId: project.channelId,
            createdBy: "user-1",
        });

        const settings = await store.getThreadSettings(
            projectThread.discordThreadId,
        );
        assert.ok(settings);
        assert.equal(settings.discordThreadId, "thread-1");
        assert.deepEqual(settings.additionalDirectories, []);
    });
});

test("updates thread settings with partial fields", async () => {
    await withStore(async (store) => {
        await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });
        const project = await store.createProject({
            guildId: "guild-1",
            channelId: "project-chan-1",
            name: "API",
            slug: "api",
            workspacePath: "/tmp/api",
            createdBy: "user-1",
        });

        await store.ensureProjectThread({
            discordThreadId: "thread-1",
            guildId: "guild-1",
            projectId: project.id,
            parentChannelId: project.channelId,
            createdBy: "user-1",
        });

        const settings = await store.setThreadSettings({
            discordThreadId: "thread-1",
            updatedBy: "user-2",
            model: "gpt-5-codex",
            networkAccessEnabled: true,
            workspaceOverridePath: "/tmp/override",
        });

        assert.equal(settings.model, "gpt-5-codex");
        assert.equal(settings.networkAccessEnabled, true);
        assert.equal(settings.workspaceOverridePath, "/tmp/override");

        const cleared = await store.setThreadSettings({
            discordThreadId: "thread-1",
            updatedBy: "user-2",
            workspaceOverridePath: null,
        });
        assert.equal(cleared.workspaceOverridePath, null);
    });
});

test("run job lifecycle supports pending -> processing -> done", async () => {
    await withStore(async (store) => {
        await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });
        const project = await store.createProject({
            guildId: "guild-1",
            channelId: "channel-1",
            name: "API",
            slug: "api",
            workspacePath: "/tmp/api",
            createdBy: "user-1",
        });
        await store.ensureProjectThread({
            discordThreadId: "thread-1",
            guildId: "guild-1",
            projectId: project.id,
            parentChannelId: "channel-1",
            createdBy: "user-1",
        });

        const runJob = await store.addOrUpdateRunJob({
            guildId: "guild-1",
            channelId: "channel-1",
            discordThreadId: "thread-1",
            messageId: "msg-1",
            authorId: "user-1",
        });

        assert.equal(runJob.status, "pending");

        const processing = await store.markRunJobProcessing("msg-1");
        assert.ok(processing);
        assert.equal(processing.status, "processing");
        assert.equal(processing.attemptCount, 1);

        await store.markRunJobDone("msg-1", ["reply-1", "reply-2"]);
        const done = await store.getRunJobByMessageId("msg-1");
        assert.ok(done);
        assert.equal(done.status, "done");
        assert.deepEqual(done.responseMessageIds, ["reply-1", "reply-2"]);
    });
});

test("recoverStaleProcessingJobs moves stale jobs back to pending", async () => {
    await withStore(async (store) => {
        await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });
        const project = await store.createProject({
            guildId: "guild-1",
            channelId: "channel-1",
            name: "API",
            slug: "api",
            workspacePath: "/tmp/api",
            createdBy: "user-1",
        });
        await store.ensureProjectThread({
            discordThreadId: "thread-1",
            guildId: "guild-1",
            projectId: project.id,
            parentChannelId: "channel-1",
            createdBy: "user-1",
        });

        await store.addOrUpdateRunJob({
            guildId: "guild-1",
            channelId: "channel-1",
            discordThreadId: "thread-1",
            messageId: "msg-1",
            authorId: "user-1",
        });
        await store.markRunJobProcessing("msg-1");

        await store.recoverStaleProcessingJobs(0);
        const recovered = await store.getRunJobByMessageId("msg-1");
        assert.ok(recovered);
        assert.equal(recovered.status, "pending");
    });
});

test("manager action lifecycle supports confirm and execute", async () => {
    await withStore(async (store) => {
        const action = await store.createManagerAction({
            guildId: "guild-1",
            requestedBy: "user-1",
            requestMessageId: "msg-1",
            planJson: JSON.stringify({
                kind: "propose_actions",
                actions: [{ type: "show_status" }],
                requires_confirmation: true,
            }),
            expiresAt: Date.now() + 5_000,
        });

        assert.equal(action.status, "pending_confirmation");

        await store.setManagerActionConfirmationMessageId(
            action.id,
            "confirm-msg",
        );
        await store.markManagerActionConfirmed(action.id);
        await store.markManagerActionExecuted(action.id);

        const executed = await store.getManagerActionById(action.id);
        assert.ok(executed);
        assert.equal(executed.status, "executed");
        assert.equal(executed.confirmationMessageId, "confirm-msg");
        assert.ok(executed.executedAt);
    });
});

test("user group policy supports defaults, set capability, and reset", async () => {
    await withStore(async (store) => {
        await store.upsertGuildInstallation({
            guildId: "guild-1",
            categoryId: "cat-1",
            managerChannelId: "mgr-1",
            adminRoleId: "role-admin",
            userRoleId: "role-user",
        });

        const created = await store.upsertUserGroupPolicy({
            guildId: "guild-1",
            updatedBy: "user-1",
        });
        assert.equal(created.allowThreadChat, true);
        assert.equal(created.allowThreadSettingsView, true);
        assert.equal(created.allowThreadSettingsSet, false);
        assert.equal(created.allowAuthManageSelf, true);

        await store.setUserPolicyCapability(
            "guild-1",
            "thread_settings_set",
            true,
            "user-2",
        );

        const updated = await store.getUserGroupPolicy("guild-1");
        assert.ok(updated);
        assert.equal(updated.allowThreadSettingsSet, true);
        assert.equal(updated.allowThreadChat, true);

        await store.setUserPolicyCapability(
            "guild-1",
            "auth_manage_self",
            false,
            "user-2",
        );
        const authUpdated = await store.getUserGroupPolicy("guild-1");
        assert.ok(authUpdated);
        assert.equal(authUpdated.allowAuthManageSelf, false);

        const authCap = await store.getUserPolicyCapability(
            "guild-1",
            "auth_manage_self",
        );
        assert.equal(authCap, false);

        const cap = await store.getUserPolicyCapability(
            "guild-1",
            "thread_settings_set",
        );
        assert.equal(cap, true);

        const reset = await store.resetUserGroupPolicy("guild-1", "user-3");
        assert.equal(reset.allowThreadSettingsSet, false);
        assert.equal(reset.allowThreadChat, true);
        assert.equal(reset.allowAuthManageSelf, true);
    });
});
