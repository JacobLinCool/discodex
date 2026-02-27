import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureDirectoryPath } from "../src/core/discord/bot-helpers.js";

function withTempDir(fn: (root: string) => void) {
    const root = mkdtempSync(path.join(tmpdir(), "discodex-dir-test-"));
    try {
        fn(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test("ensureDirectoryPath creates a missing directory tree", () => {
    withTempDir((root) => {
        const target = path.join(root, "a", "b", "c");
        const resolved = ensureDirectoryPath(target, "test-directory");
        assert.equal(resolved, path.resolve(target));
    });
});

test("ensureDirectoryPath throws when path points to a file", () => {
    withTempDir((root) => {
        const target = path.join(root, "not-a-dir");
        writeFileSync(target, "x");
        assert.throws(
            () => ensureDirectoryPath(target, "test-directory"),
            /not a directory/,
        );
    });
});
