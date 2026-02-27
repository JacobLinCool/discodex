import assert from "node:assert/strict";
import test from "node:test";
import {
    parseThreadSettingState,
    toAccessAuditLog,
} from "../src/core/storage/state-mappers.js";

test("parseThreadSettingState throws on invalid JSON array", () => {
    assert.throws(
        () =>
            parseThreadSettingState({
                model: null,
                reasoningEffort: null,
                approvalPolicy: null,
                sandboxMode: null,
                webSearchMode: null,
                networkAccessEnabled: null,
                worktreeName: null,
                additionalDirectoriesJson: "{bad",
            }),
        /Invalid thread_settings\.additional_directories_json/,
    );
});

test("parseThreadSettingState throws on invalid enum value", () => {
    assert.throws(
        () =>
            parseThreadSettingState({
                model: null,
                reasoningEffort: "legacy",
                approvalPolicy: null,
                sandboxMode: null,
                webSearchMode: null,
                networkAccessEnabled: null,
                worktreeName: null,
                additionalDirectoriesJson: "[]",
            }),
        /Invalid thread_settings\.reasoning_effort/,
    );
});

test("toAccessAuditLog throws on unknown capability", () => {
    assert.throws(
        () =>
            toAccessAuditLog({
                id: 1,
                guildId: "guild-1",
                actorId: "user-1",
                capability: "legacy_key",
                allowed: false,
                source: "test",
                context: "test",
                createdAt: 1,
            } as any),
        /Invalid access_audit_logs\.capability/,
    );
});
