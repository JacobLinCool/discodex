import assert from "node:assert/strict";
import test from "node:test";
import { MissingCodexAuthError } from "../src/core/codex-home.js";
import {
    getFailureEmbed,
    getManagerPlanningFailureEmbed,
} from "../src/core/discord/bot-helpers.js";

function embedToText(embed: { data: { title?: string; description?: string; fields?: Array<{ name: string; value: string }> } }) {
    const parts = [embed.data.title ?? "", embed.data.description ?? ""];
    for (const f of embed.data.fields ?? []) {
        parts.push(f.name, f.value);
    }
    return parts.join(" ");
}

test("manager planning failure prompts /auth login when auth is missing", () => {
    const embed = getManagerPlanningFailureEmbed(
        new MissingCodexAuthError({
            profileId: "default",
            profileKind: "default",
            authPath: "/tmp/auth.json",
            message:
                "Missing Codex auth file for default profile at /tmp/auth.json.",
        }),
    );

    const text = embedToText(embed);
    assert.match(text, /\/auth login/);
    assert.match(text, /not logged in/i);
});

test("manager planning failure keeps generic error reply for non-auth errors", () => {
    const embed = getManagerPlanningFailureEmbed(new Error("boom"));
    const text = embedToText(embed);
    assert.match(text, /Manager Planning Failed/);
    assert.match(text, /boom/);
});

test("thread failure prompts /auth login when auth is missing", () => {
    const embed = getFailureEmbed(
        "raw error",
        new MissingCodexAuthError({
            profileId: "123",
            profileKind: "user",
            authPath: "/tmp/u-auth.json",
            message:
                "Missing Codex auth file for user profile 123 at /tmp/u-auth.json.",
        }),
    );

    const text = embedToText(embed);
    assert.match(text, /\/auth login/);
    assert.match(text, /not logged in/i);
});
