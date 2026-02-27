import assert from "node:assert/strict";
import test from "node:test";
import { buildApplicationCommands } from "../src/core/discord/commands.js";

type CommandOption = {
    type: number;
    name: string;
    options?: CommandOption[];
    choices?: Array<{ name: string; value: string }>;
};

function findCommand(name: string) {
    return buildApplicationCommands().find((command) => command.name === name);
}

test("/auth command has login/logout/status subcommands", () => {
    const auth = findCommand("auth");
    assert.ok(auth);

    const options = (auth.options ?? []) as CommandOption[];
    const subcommands = options
        .filter((option) => option.type === 1)
        .map((option) => option.name)
        .sort();
    assert.deepEqual(subcommands, ["login", "logout", "status"]);

    const login = options.find((option) => option.name === "login");
    assert.ok(login);
    const forceOption = (login?.options ?? []).find(
        (option) => option.name === "force",
    );
    assert.ok(forceOption);
});

test("/access policy set capability includes auth_manage_self", () => {
    const access = findCommand("access");
    assert.ok(access);

    const accessOptions = (access.options ?? []) as CommandOption[];
    const policyGroup = accessOptions.find(
        (option) => option.name === "policy",
    );
    assert.ok(policyGroup);

    const policyOptions = policyGroup?.options ?? [];
    const setSubcommand = policyOptions.find((option) => option.name === "set");
    assert.ok(setSubcommand);

    const capabilityOption = (setSubcommand?.options ?? []).find(
        (option) => option.name === "capability",
    );
    assert.ok(capabilityOption);

    const choices = capabilityOption?.choices ?? [];
    assert.equal(
        choices.some((choice) => choice.value === "auth_manage_self"),
        true,
    );
});
