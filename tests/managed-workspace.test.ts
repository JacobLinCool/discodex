import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createManagedWorkspaceRuntime } from "../src/core/workspace/managed-workspace.js";
import { commitFile, initRepoWithCommit } from "./helpers/git.js";
import { withTempDir } from "./helpers/tmp.js";

test("allocateWorkspaceId avoids existing folders and reserved ids", async () => {
    await withTempDir("discodex-workspace-test-", async (root) => {
        const runtime = createManagedWorkspaceRuntime(root);
        await mkdir(path.join(root, "api"), { recursive: true });

        const workspaceId = await runtime.allocateWorkspaceId({
            baseName: "API",
            isTaken: async (candidate) => candidate === "api-2",
        });

        assert.equal(workspaceId, "api-3");
    });
});

test("createRepository supports init mode", async () => {
    await withTempDir("discodex-workspace-test-", async (root) => {
        const runtime = createManagedWorkspaceRuntime(root);
        const paths = await runtime.createRepository({
            workspaceId: "api",
            source: { type: "init" },
        });

        await runtime.assertGitRepository(paths.repositoryPath);
        assert.equal(
            paths.repositoryPath.endsWith(path.join("api", "repository")),
            true,
        );
    });
});

test("createRepository supports clone mode", async () => {
    await withTempDir("discodex-workspace-test-", async (root) => {
        const sourceRepo = path.join(root, "source");
        await initRepoWithCommit(sourceRepo);

        const runtime = createManagedWorkspaceRuntime(
            path.join(root, "managed"),
        );
        const paths = await runtime.createRepository({
            workspaceId: "api",
            source: {
                type: "clone",
                source: sourceRepo,
            },
        });

        await runtime.assertGitRepository(paths.repositoryPath);
    });
});

test("create/list/delete worktree lifecycle works in managed workspace", async () => {
    await withTempDir("discodex-workspace-test-", async (root) => {
        const runtime = createManagedWorkspaceRuntime(root);
        const paths = await runtime.createRepository({
            workspaceId: "api",
            source: { type: "init" },
        });

        await commitFile(paths.repositoryPath, "base.txt", "base\n");

        const created = await runtime.createWorktree({
            workspaceId: "api",
            worktreeName: "feature-x",
            branchName: "feat/feature-x",
        });
        assert.equal(created.name, "feature-x");

        const listed = await runtime.listWorktrees("api");
        assert.equal(
            listed.some((entry) => entry.name === "feature-x"),
            true,
        );

        await runtime.deleteWorktree({
            workspaceId: "api",
            worktreeName: "feature-x",
        });

        const afterDelete = await runtime.listWorktrees("api");
        assert.equal(
            afterDelete.some((entry) => entry.name === "feature-x"),
            false,
        );
    });
});
