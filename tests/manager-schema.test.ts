import assert from "node:assert/strict";
import test from "node:test";
import {
    managerOutputSchema,
    parseManagerPlan,
} from "../src/core/discord/manager-schema.js";

test("manager output schema avoids unsupported oneOf keyword", () => {
    const serialized = JSON.stringify(managerOutputSchema);
    assert.equal(serialized.includes("\"oneOf\""), false);
});

test("manager output schema provides strict required arrays", () => {
    const actionsItems = managerOutputSchema.properties.actions.items as {
        required: readonly string[];
        properties: {
            defaults: {
                required: readonly string[];
            };
        };
    };

    assert.deepEqual(managerOutputSchema.required, [
        "kind",
        "reply",
        "actions",
        "requires_confirmation",
        "clarification_question",
    ]);
    assert.deepEqual(actionsItems.required, [
        "type",
        "channel_id",
        "project_name",
        "workspace_path",
        "new_name",
        "defaults",
    ]);
    assert.deepEqual(actionsItems.properties.defaults.required, [
        "model",
        "reasoning_effort",
        "approval_policy",
        "sandbox_mode",
        "web_search_mode",
        "network_access_enabled",
    ]);
});

test("parseManagerPlan accepts valid create_project action", () => {
    const plan = parseManagerPlan(
        JSON.stringify({
            kind: "propose_actions",
            reply: "I can create it.",
            requires_confirmation: true,
            actions: [
                {
                    type: "create_project",
                    project_name: "test project",
                    workspace_path: "/Users/example/repo",
                },
            ],
        }),
    );

    assert.equal(plan.kind, "propose_actions");
    assert.equal(plan.actions[0]?.type, "create_project");
});

test("parseManagerPlan normalizes null-heavy action payload from output schema", () => {
    const plan = parseManagerPlan(
        JSON.stringify({
            kind: "propose_actions",
            reply: null,
            clarification_question: null,
            requires_confirmation: true,
            actions: [
                {
                    type: "create_project",
                    channel_id: null,
                    project_name: "test project",
                    workspace_path: "/Users/example/repo",
                    new_name: null,
                    defaults: null,
                },
            ],
        }),
    );

    assert.equal(plan.kind, "propose_actions");
    assert.equal(plan.reply, undefined);
    assert.equal(plan.clarification_question, undefined);
    assert.equal(plan.actions[0]?.type, "create_project");
});

test("parseManagerPlan rejects invalid action payload", () => {
    assert.throws(() =>
        parseManagerPlan(
            JSON.stringify({
                kind: "propose_actions",
                requires_confirmation: true,
                actions: [
                    {
                        type: "rename_project",
                        project_name: "old-name",
                    },
                ],
            }),
        ),
    );
});
