import { SlashCommandBuilder } from "discord.js";
import { CAPABILITY_VALUES } from "../access-policy.js";
import {
    APPROVAL_POLICY_VALUES,
    REASONING_EFFORT_VALUES,
    SANDBOX_MODE_VALUES,
    WEB_SEARCH_MODE_VALUES,
} from "../codex-options.js";

export {
    APPROVAL_POLICY_VALUES,
    CAPABILITY_VALUES,
    REASONING_EFFORT_VALUES,
    SANDBOX_MODE_VALUES,
    WEB_SEARCH_MODE_VALUES,
};

export function buildApplicationCommands() {
    const initCommand = new SlashCommandBuilder()
        .setName("init")
        .setDescription(
            "Initialize Discordex collection/category and manager channel",
        );

    const threadCommand = new SlashCommandBuilder()
        .setName("thread")
        .setDescription("Manage the active Discordex project thread")
        .addSubcommandGroup((group) =>
            group
                .setName("settings")
                .setDescription("View or update thread settings")
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("view")
                        .setDescription("Show current thread settings"),
                )
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("set")
                        .setDescription("Update thread settings")
                        .addStringOption((option) =>
                            option
                                .setName("model")
                                .setDescription("Discordex model")
                                .setRequired(false),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("reasoning_effort")
                                .setDescription("Model reasoning effort")
                                .setRequired(false)
                                .addChoices(
                                    ...REASONING_EFFORT_VALUES.map((value) => ({
                                        name: value,
                                        value,
                                    })),
                                ),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("approval_policy")
                                .setDescription("Discordex approval policy")
                                .setRequired(false)
                                .addChoices(
                                    ...APPROVAL_POLICY_VALUES.map((value) => ({
                                        name: value,
                                        value,
                                    })),
                                ),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("sandbox_mode")
                                .setDescription("Discordex sandbox mode")
                                .setRequired(false)
                                .addChoices(
                                    ...SANDBOX_MODE_VALUES.map((value) => ({
                                        name: value,
                                        value,
                                    })),
                                ),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("web_search_mode")
                                .setDescription("Discordex web search mode")
                                .setRequired(false)
                                .addChoices(
                                    ...WEB_SEARCH_MODE_VALUES.map((value) => ({
                                        name: value,
                                        value,
                                    })),
                                ),
                        )
                        .addBooleanOption((option) =>
                            option
                                .setName("network_access_enabled")
                                .setDescription(
                                    "Allow network access for this thread",
                                )
                                .setRequired(false),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("workspace_override_path")
                                .setDescription(
                                    "Absolute workspace path override",
                                )
                                .setRequired(false),
                        ),
                ),
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("pause")
                .setDescription("Pause Discordex processing in this thread"),
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("resume")
                .setDescription("Resume Discordex processing in this thread"),
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("reset_context")
                .setDescription("Reset stored Discordex context for this thread"),
        );

    const managerCommand = new SlashCommandBuilder()
        .setName("manager")
        .setDescription("Manager channel controls")
        .addSubcommand((subcommand) =>
            subcommand
                .setName("debug")
                .setDescription(
                    "Enable or disable manager raw schema debug output",
                )
                .addStringOption((option) =>
                    option
                        .setName("mode")
                        .setDescription("Debug mode")
                        .setRequired(true)
                        .addChoices(
                            { name: "on", value: "on" },
                            { name: "off", value: "off" },
                        ),
                ),
        );

    const accessCommand = new SlashCommandBuilder()
        .setName("access")
        .setDescription("Manage discordex admin/user roles and user policy")
        .addSubcommand((subcommand) =>
            subcommand
                .setName("status")
                .setDescription("Show current role mapping and user policy"),
        )
        .addSubcommandGroup((group) =>
            group
                .setName("role")
                .setDescription("Manage discordex group roles")
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("set")
                        .setDescription(
                            "Set mapped role for discordex admin/user group",
                        )
                        .addStringOption((option) =>
                            option
                                .setName("group")
                                .setDescription("Group to update")
                                .setRequired(true)
                                .addChoices(
                                    { name: "admin", value: "admin" },
                                    { name: "user", value: "user" },
                                ),
                        )
                        .addRoleOption((option) =>
                            option
                                .setName("role")
                                .setDescription("Discord role to map")
                                .setRequired(true),
                        ),
                ),
        )
        .addSubcommandGroup((group) =>
            group
                .setName("policy")
                .setDescription("Manage guild user capability policy")
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("view")
                        .setDescription("Show current guild user policy"),
                )
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("set")
                        .setDescription("Set one user capability on or off")
                        .addStringOption((option) =>
                            option
                                .setName("capability")
                                .setDescription("Capability key")
                                .setRequired(true)
                                .addChoices(
                                    ...CAPABILITY_VALUES.map((value) => ({
                                        name: value,
                                        value,
                                    })),
                                ),
                        )
                        .addStringOption((option) =>
                            option
                                .setName("mode")
                                .setDescription("Enable or disable capability")
                                .setRequired(true)
                                .addChoices(
                                    { name: "on", value: "on" },
                                    { name: "off", value: "off" },
                                ),
                        ),
                )
                .addSubcommand((subcommand) =>
                    subcommand
                        .setName("reset")
                        .setDescription("Reset guild user policy to defaults"),
                ),
        );

    return [
        initCommand.toJSON(),
        threadCommand.toJSON(),
        managerCommand.toJSON(),
        accessCommand.toJSON(),
    ];
}
