import assert from "node:assert/strict";
import test from "node:test";
import type { AppConfig } from "../src/core/config.js";
import { resolveThreadOptions } from "../src/core/discord/bot-helpers.js";
import type { Project, ThreadSettings } from "../src/core/storage/state.js";
import { createManagedWorkspaceRuntime } from "../src/core/workspace/managed-workspace.js";
import { commitFile } from "./helpers/git.js";
import { withTempDir } from "./helpers/tmp.js";

const testConfig = {
    DEFAULT_MODEL: undefined,
    DEFAULT_REASONING_EFFORT: undefined,
    DEFAULT_APPROVAL_POLICY: undefined,
    DEFAULT_SANDBOX_MODE: undefined,
    DEFAULT_WEB_SEARCH_MODE: undefined,
    DEFAULT_NETWORK_ACCESS_ENABLED: false,
} as unknown as AppConfig;

const baseProject = {
    id: 1,
    guildId: "guild-1",
    channelId: "channel-1",
    name: "API",
    slug: "api",
    workspaceId: "api",
    status: "active",
    defaultModel: null,
    defaultReasoningEffort: null,
    defaultApprovalPolicy: null,
    defaultSandboxMode: null,
    defaultWebSearchMode: null,
    defaultNetworkAccessEnabled: false,
    createdBy: "user-1",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    archivedAt: null,
} as Project;

function makeSettings(overrides?: Partial<ThreadSettings>) {
    return {
        discordThreadId: "thread-1",
        model: null,
        reasoningEffort: null,
        approvalPolicy: null,
        sandboxMode: null,
        webSearchMode: null,
        networkAccessEnabled: null,
        worktreeName: null,
        additionalDirectories: [],
        updatedBy: "user-1",
        updatedAt: Date.now(),
        ...overrides,
    } as ThreadSettings;
}

test("resolveThreadOptions uses repository path when worktreeName is null", async () => {
    await withTempDir("discodex-thread-options-test-", async (root) => {
        const runtime = createManagedWorkspaceRuntime(root);
        const paths = await runtime.createRepository({
            workspaceId: "api",
            source: { type: "init" },
        });

        const resolved = await resolveThreadOptions({
            config: testConfig,
            project: baseProject,
            settings: makeSettings({ worktreeName: null }),
            workspaceRuntime: runtime,
        });

        assert.equal(resolved.workingDirectory, paths.repositoryPath);
        assert.equal(
            resolved.threadOptions.workingDirectory,
            paths.repositoryPath,
        );
    });
});

test("resolveThreadOptions uses worktree path when worktreeName is set", async () => {
    await withTempDir("discodex-thread-options-test-", async (root) => {
        const runtime = createManagedWorkspaceRuntime(root);
        const paths = await runtime.createRepository({
            workspaceId: "api",
            source: { type: "init" },
        });

        await commitFile(paths.repositoryPath, "base.txt", "base\n");
        await runtime.createWorktree({
            workspaceId: "api",
            worktreeName: "feature-x",
            branchName: "feat/feature-x",
        });

        const resolved = await resolveThreadOptions({
            config: testConfig,
            project: baseProject,
            settings: makeSettings({ worktreeName: "feature-x" }),
            workspaceRuntime: runtime,
        });

        assert.equal(
            resolved.workingDirectory,
            runtime.resolveWorkingDirectory("api", "feature-x"),
        );
    });
});
