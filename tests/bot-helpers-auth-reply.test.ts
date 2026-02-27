import assert from "node:assert/strict";
import test from "node:test";
import { MissingCodexAuthError } from "../src/core/codex-home.js";
import {
    getFailureReply,
    getManagerPlanningFailureReply,
} from "../src/core/discord/bot-helpers.js";

test("manager planning failure prompts /auth login when auth is missing", () => {
    const reply = getManagerPlanningFailureReply(
        new MissingCodexAuthError({
            profileId: "default",
            profileKind: "default",
            authPath: "/tmp/auth.json",
            message:
                "Missing Codex auth file for default profile at /tmp/auth.json.",
        }),
    );

    assert.match(reply, /\/auth login/);
    assert.match(reply, /Codex is not logged in/);
});

test("manager planning failure keeps generic error reply for non-auth errors", () => {
    const reply = getManagerPlanningFailureReply(new Error("boom"));
    assert.match(reply, /^Manager planning failed:/);
    assert.match(reply, /boom/);
});

test("thread failure prompts /auth login when auth is missing", () => {
    const reply = getFailureReply(
        "raw error",
        new MissingCodexAuthError({
            profileId: "123",
            profileKind: "user",
            authPath: "/tmp/u-auth.json",
            message:
                "Missing Codex auth file for user profile 123 at /tmp/u-auth.json.",
        }),
    );

    assert.match(reply, /\/auth login/);
    assert.match(reply, /cannot process this thread message/);
});
