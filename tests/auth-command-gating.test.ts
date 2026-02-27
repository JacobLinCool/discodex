import assert from "node:assert/strict";
import test from "node:test";
import { isAuthCommandEnabled } from "../src/core/discord/auth-command.js";

test("auth command is enabled in multi-user mode", () => {
    assert.equal(
        isAuthCommandEnabled({
            multiUserEnabled: true,
            useSystemCodexHome: true,
        }),
        true,
    );
});

test("auth command is enabled in single-user managed Codex home mode", () => {
    assert.equal(
        isAuthCommandEnabled({
            multiUserEnabled: false,
            useSystemCodexHome: false,
        }),
        true,
    );
});

test("auth command is disabled in single-user system Codex home mode", () => {
    assert.equal(
        isAuthCommandEnabled({
            multiUserEnabled: false,
            useSystemCodexHome: true,
        }),
        false,
    );
});
