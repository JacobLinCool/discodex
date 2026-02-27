import type { ThreadEvent } from "@openai/codex-sdk";
import type { EmbedBuilder } from "discord.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
    createRunProgressState,
    renderRunProgressLogFile,
    renderRunProgressMessage,
    updateRunProgressState,
} from "../src/core/discord/bot-helpers.js";

function embedToSearchableText(embeds: EmbedBuilder[]): string {
    const parts: string[] = [];
    for (const embed of embeds) {
        const data = embed.data;
        if (data.title) parts.push(data.title);
        if (data.description) parts.push(data.description);
        if (data.footer?.text) parts.push(data.footer.text);
        for (const field of data.fields ?? []) {
            parts.push(field.name);
            parts.push(field.value);
        }
    }
    return parts.join("\n");
}

test("compact progress message hides low-level internals", () => {
    const state = createRunProgressState();
    state.startedAtMs = Date.now() - 15_000;

    const commandStartEvent: ThreadEvent = {
        type: "item.started",
        item: {
            id: "cmd-1",
            type: "command_execution",
            command: "/bin/zsh -lc 'rg -n usage src'",
            aggregated_output: "",
            status: "in_progress",
        },
    };

    const commandDoneEvent: ThreadEvent = {
        type: "item.completed",
        item: {
            id: "cmd-1",
            type: "command_execution",
            command: "/bin/zsh -lc 'rg -n usage src'",
            aggregated_output: "ok",
            status: "completed",
            exit_code: 0,
        },
    };

    updateRunProgressState(state, commandStartEvent, 8);
    updateRunProgressState(state, commandDoneEvent, 8);
    state.threadId = "thread-abc";
    state.usage = {
        input_tokens: 1234,
        cached_input_tokens: 100,
        output_tokens: 321,
    };

    const payload = renderRunProgressMessage({
        state,
        status: "completed",
        updateIntervalMs: 2500,
    });

    const text = embedToSearchableText(payload.embeds);
    assert.equal(text.includes("Discodex Completed"), true);
    assert.equal(text.includes("See attached file"), true);
    assert.equal(text.includes("Recent Activity"), false);
    assert.equal(text.includes("Discodex Thread"), false);
    assert.equal(text.includes("Usage"), false);
    assert.equal(text.includes("/bin/zsh"), false);
    assert.equal(text.includes("cmd done(0):"), false);
});

test("verbose progress message still includes internals for debugging", () => {
    const state = createRunProgressState();
    state.startedAtMs = Date.now() - 5_000;
    state.threadId = "thread-123";
    state.usage = {
        input_tokens: 100,
        cached_input_tokens: 50,
        output_tokens: 20,
    };
    state.recent.push("command: /bin/zsh -lc 'echo hi'");

    const payload = renderRunProgressMessage({
        state,
        status: "running",
        updateIntervalMs: 2500,
        verbose: true,
    });

    const text = embedToSearchableText(payload.embeds);
    assert.equal(text.includes("Recent Events"), true);
    assert.equal(text.includes("Discodex Thread"), true);
    assert.equal(text.includes("Usage"), true);
});

test("compact progress message summarizes file changes and tool usage", () => {
    const state = createRunProgressState();
    state.startedAtMs = Date.now() - 8_000;

    updateRunProgressState(
        state,
        {
            type: "item.completed",
            item: {
                id: "patch-1",
                type: "file_change",
                status: "completed",
                changes: [
                    { path: "src/core/discord/bot.ts", kind: "update" },
                    {
                        path: "src/core/discord/manager-schema.ts",
                        kind: "update",
                    },
                ],
            },
        },
        8,
    );
    updateRunProgressState(
        state,
        {
            type: "item.completed",
            item: {
                id: "tool-1",
                type: "mcp_tool_call",
                server: "notion",
                tool: "search",
                arguments: {},
                status: "completed",
            },
        },
        8,
    );

    const payload = renderRunProgressMessage({
        state,
        status: "running",
        updateIntervalMs: 2500,
    });

    const text = embedToSearchableText(payload.embeds);
    assert.equal(text.includes("files completed:"), true);
    assert.equal(text.includes("tool done: notion/search"), true);
});

test("running progress shows rolling last 5 lines only", () => {
    const state = createRunProgressState();
    state.startedAtMs = Date.now() - 12_000;
    for (let index = 0; index < 7; index += 1) {
        state.recent.push(`line-${index}`);
    }

    const payload = renderRunProgressMessage({
        state,
        status: "running",
        updateIntervalMs: 2500,
    });

    const text = embedToSearchableText(payload.embeds);
    assert.equal(text.includes("Recent Activity"), true);
    assert.equal(text.includes("line-0"), false);
    assert.equal(text.includes("line-1"), false);
    assert.equal(text.includes("line-2"), true);
    assert.equal(text.includes("line-6"), true);
});

test("run progress log file includes full activity history", () => {
    const state = createRunProgressState();
    state.history.push("tool done: notion/search");
    state.history.push("files completed: ~src/core/discord/bot.ts");

    const logFile = renderRunProgressLogFile({
        state,
        status: "completed",
        runJobMessageId: "12345",
    });

    assert.equal(logFile.includes("# Discodex Run Log"), true);
    assert.equal(logFile.includes("run job message id: 12345"), true);
    assert.equal(logFile.includes("tool done: notion/search"), true);
    assert.equal(
        logFile.includes("files completed: ~src/core/discord/bot.ts"),
        true,
    );
});
