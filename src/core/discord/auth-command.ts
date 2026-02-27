import type { ChatInputCommandInteraction } from "discord.js";
import { execa } from "execa";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AccessDecision } from "../access-policy.js";
import type { CodexProfileRuntime } from "../codex-home.js";
import type { AppConfig } from "../config.js";
import { formatError, isNotFoundError } from "../errors.js";
import type { BotStateStore } from "../storage/state.js";
import {
    extractDeviceAuthInfo,
    parseAuthStatusFromRaw,
    stripAnsi,
    type AuthStatus,
} from "./auth.js";
import { truncateForDiscord } from "./bot-helpers.js";
import type { CapabilityCheckArgs } from "./bot-manager.js";
import {
    EmbedColors,
    errorEmbed,
    infoEmbed,
    successEmbed,
    warningEmbed,
} from "./embeds.js";
import { resolveGuildCommandContext } from "./interaction-context.js";

const AUTH_LOGIN_TIMEOUT_MS = 16 * 60 * 1000;

export function isAuthCommandEnabled(args: {
    multiUserEnabled: boolean;
    useSystemCodexHome: boolean;
}) {
    return args.multiUserEnabled || !args.useSystemCodexHome;
}

function summarizeSingleLine(input: string, max = 200) {
    const normalized = input.replace(/\s+/g, " ").trim();
    if (normalized.length <= max) return normalized;
    return `${normalized.slice(0, max - 3)}...`;
}

function summarizeExecaFailure(result: {
    signal?: NodeJS.Signals;
    exitCode?: number;
    shortMessage?: unknown;
    originalMessage?: unknown;
    message?: unknown;
    code?: unknown;
}) {
    if (result.signal) {
        return `terminated by signal ${result.signal}`;
    }
    if (typeof result.exitCode === "number") {
        return `exit code ${result.exitCode}`;
    }
    if (typeof result.shortMessage === "string" && result.shortMessage.trim()) {
        return summarizeSingleLine(result.shortMessage, 300);
    }
    if (
        typeof result.originalMessage === "string" &&
        result.originalMessage.trim()
    ) {
        return summarizeSingleLine(result.originalMessage, 300);
    }
    if (typeof result.message === "string" && result.message.trim()) {
        return summarizeSingleLine(result.message, 300);
    }
    if (typeof result.code === "string" && result.code.trim()) {
        return result.code;
    }
    return "command failed";
}

export function createAuthCommandHandler(deps: {
    stateStore: BotStateStore;
    codexProfileRuntime: CodexProfileRuntime;
    runtimeConfig: AppConfig;
    checkCapability: (args: CapabilityCheckArgs) => Promise<AccessDecision>;
    activeAuthLoginProfiles: Set<string>;
}) {
    async function readAuthStatus(profileId: string): Promise<{
        profileId: string;
        authFilePath: string;
        status: AuthStatus;
    }> {
        await deps.codexProfileRuntime.buildCodexEnv(profileId, {
            requireAuth: false,
        });
        const profileHome =
            deps.codexProfileRuntime.getProfileHomePath(profileId);
        const authFilePath = path.join(profileHome, "auth.json");

        try {
            const rawAuthJson = await readFile(authFilePath, "utf8");
            return {
                profileId,
                authFilePath,
                status: parseAuthStatusFromRaw(rawAuthJson),
            };
        } catch (error) {
            if (isNotFoundError(error)) {
                return {
                    profileId,
                    authFilePath,
                    status: {
                        state: "not_logged_in",
                        reason: "missing_auth_file",
                    },
                };
            }
            throw error;
        }
    }

    function renderAuthStatusEmbed(input: {
        profileId: string;
        authFilePath: string;
        status: AuthStatus;
    }) {
        if (input.status.state === "not_logged_in") {
            const embed = errorEmbed("Authentication Status", "Not logged in");
            embed.addFields(
                {
                    name: "Profile",
                    value: input.profileId,
                    inline: true,
                },
                {
                    name: "Detail",
                    value:
                        input.status.reason === "missing_auth_file"
                            ? "auth.json file not found"
                            : "access_token missing in auth.json",
                    inline: false,
                },
            );
            embed.setFooter({ text: "Run /auth login to authenticate" });
            return embed;
        }

        if (input.status.state === "invalid_auth_file") {
            const embed = errorEmbed(
                "Authentication Status",
                "Auth file is invalid",
            );
            embed.addFields(
                {
                    name: "Profile",
                    value: input.profileId,
                    inline: true,
                },
                {
                    name: "Detail",
                    value: input.status.reason,
                    inline: false,
                },
            );
            return embed;
        }

        const color = input.status.expired
            ? EmbedColors.Warning
            : EmbedColors.Success;
        const statusLabel = input.status.expired
            ? "Logged in (token expired)"
            : "Logged in";
        const embed = infoEmbed("Authentication Status", statusLabel);
        embed.setColor(color);
        embed.addFields(
            {
                name: "Profile",
                value: input.profileId,
                inline: true,
            },
            {
                name: "Email",
                value: input.status.email ?? "unknown",
                inline: true,
            },
            {
                name: "Plan",
                value: input.status.planType ?? "unknown",
                inline: true,
            },
            {
                name: "Expires At",
                value: input.status.expiresAtIso ?? "unknown",
                inline: true,
            },
        );
        if (input.status.expired) {
            embed.setFooter({
                text: "Discodex | Run /auth login force:true to re-authorize",
            });
        }
        return embed;
    }

    function renderDeviceAuthEmbed(input: {
        verificationUrl: string | null;
        userCode: string | null;
    }) {
        const url =
            input.verificationUrl ?? "https://auth.openai.com/codex/device";
        const embed = warningEmbed(
            "Device Authorization",
            [
                `1. Open: [${url}](${url})`,
                `2. Enter code: ${
                    input.userCode
                        ? `**\`${input.userCode}\`**`
                        : "_(waiting for device code...)_"
                }`,
            ].join("\n"),
        );
        embed.setFooter({
            text: "Discodex | This message will update automatically",
        });
        return embed;
    }

    async function runCodexCommand(args: {
        profileId: string;
        command: string[];
        timeoutMs: number;
    }) {
        const env = await deps.codexProfileRuntime.buildCodexEnv(
            args.profileId,
            {
                requireAuth: false,
            },
        );
        const subprocess = execa(deps.runtimeConfig.CODEX_BIN, args.command, {
            env: {
                ...env,
                NO_COLOR: "1",
            },
            all: true,
            reject: false,
            timeout: args.timeoutMs,
            killSignal: "SIGTERM",
            forceKillAfterDelay: 2_000,
        });

        let output = "";
        const appendOutput = (chunk: Buffer | string) => {
            output += stripAnsi(chunk.toString());
            if (output.length > 12_000) {
                output = output.slice(-12_000);
            }
        };
        subprocess.all?.on("data", appendOutput);

        const completed = await subprocess;
        if (!output && typeof completed.all === "string") {
            output = stripAnsi(completed.all.slice(-12_000));
        }

        if (completed.timedOut) {
            return {
                ok: false,
                output: output.trim(),
                error: `timed out after ${Math.round(args.timeoutMs / 1000)} seconds`,
            };
        }

        if (!completed.failed) {
            return {
                ok: true,
                output: output.trim(),
            };
        }

        return {
            ok: false,
            output: output.trim(),
            error: summarizeExecaFailure(completed),
        };
    }

    async function runDeviceAuthLogin(args: {
        profileId: string;
        onDeviceAuthInfo?: (info: {
            verificationUrl: string | null;
            userCode: string | null;
        }) => void;
    }) {
        const env = await deps.codexProfileRuntime.buildCodexEnv(
            args.profileId,
            {
                requireAuth: false,
            },
        );
        const subprocess = execa(
            deps.runtimeConfig.CODEX_BIN,
            ["login", "--device-auth"],
            {
                env: {
                    ...env,
                    NO_COLOR: "1",
                },
                all: true,
                reject: false,
                timeout: AUTH_LOGIN_TIMEOUT_MS,
                killSignal: "SIGTERM",
                forceKillAfterDelay: 2_000,
            },
        );

        let output = "";
        let latestInfo = {
            verificationUrl: null as string | null,
            userCode: null as string | null,
        };
        const appendOutput = (chunk: Buffer | string) => {
            output += stripAnsi(chunk.toString());
            if (output.length > 16_000) {
                output = output.slice(-16_000);
            }
            const next = extractDeviceAuthInfo(output);
            if (
                next.verificationUrl !== latestInfo.verificationUrl ||
                next.userCode !== latestInfo.userCode
            ) {
                latestInfo = next;
                args.onDeviceAuthInfo?.(next);
            }
        };
        subprocess.all?.on("data", appendOutput);

        const completed = await subprocess;
        if (!output && typeof completed.all === "string") {
            output = stripAnsi(completed.all.slice(-16_000));
        }
        const finalInfo = extractDeviceAuthInfo(output);
        if (
            finalInfo.verificationUrl !== latestInfo.verificationUrl ||
            finalInfo.userCode !== latestInfo.userCode
        ) {
            latestInfo = finalInfo;
            args.onDeviceAuthInfo?.(finalInfo);
        }

        if (completed.timedOut) {
            return {
                status: "timeout" as const,
                output: output.trim(),
                info: latestInfo,
            };
        }

        if (completed.failed) {
            return {
                status: "failed" as const,
                output: output.trim(),
                info: latestInfo,
                error: summarizeExecaFailure(completed),
            };
        }

        return {
            status: "success" as const,
            output: output.trim(),
            info: latestInfo,
        };
    }

    return async function handleAuthCommand(
        interaction: ChatInputCommandInteraction,
    ) {
        const context = await resolveGuildCommandContext({
            interaction,
            stateStore: deps.stateStore,
        });
        if (!context) {
            return;
        }
        const { guild, installation, member } = context;

        if (
            !isAuthCommandEnabled({
                multiUserEnabled:
                    deps.runtimeConfig.DISCODEX_MULTI_USER_ENABLED,
                useSystemCodexHome:
                    deps.runtimeConfig.DISCODEX_USE_SYSTEM_CODEX_HOME,
            })
        ) {
            const embed = infoEmbed(
                "Auth Disabled",
                "Auth commands are disabled when `DISCODEX_MULTI_USER_ENABLED=false` and `DISCODEX_USE_SYSTEM_CODEX_HOME=true`.",
            );
            await interaction.reply({
                embeds: [embed],
                flags: ["Ephemeral"],
            });
            return;
        }

        const decision = await deps.checkCapability({
            guild,
            installation,
            member,
            actorId: interaction.user.id,
            capability: "auth_manage_self",
            context: `auth_command:${interaction.options.getSubcommand()}`,
            auditAllow: true,
        });
        if (!decision.allowed) {
            const denyEmbed = warningEmbed(
                "Permission Denied",
                `You do not have the \`auth_manage_self\` capability: ${decision.reason}`,
            );
            await interaction.reply({
                embeds: [denyEmbed],
                flags: ["Ephemeral"],
            });
            return;
        }

        const profileId = deps.codexProfileRuntime.resolveProfileId(
            interaction.user.id,
        );
        const subcommand = interaction.options.getSubcommand();

        if (subcommand === "status") {
            try {
                const authStatus = await readAuthStatus(profileId);
                await interaction.reply({
                    embeds: [renderAuthStatusEmbed(authStatus)],
                    flags: ["Ephemeral"],
                });
            } catch (error) {
                const embed = errorEmbed(
                    "Auth Status Failed",
                    truncateForDiscord(
                        `Failed to read auth status: ${formatError(error)}`,
                        1024,
                    ),
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
            }
            return;
        }

        if (subcommand === "logout") {
            if (deps.activeAuthLoginProfiles.has(profileId)) {
                const embed = warningEmbed(
                    "Login In Progress",
                    "A login flow is already running for your profile. Wait for it to finish before logging out.",
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
                return;
            }

            try {
                const logoutResult = await runCodexCommand({
                    profileId,
                    command: ["logout"],
                    timeoutMs: 30_000,
                });
                const authStatus = await readAuthStatus(profileId);
                if (logoutResult.ok) {
                    const embed = successEmbed(
                        "Logged Out",
                        "You have been logged out successfully.",
                    );
                    if (logoutResult.output) {
                        embed.addFields({
                            name: "CLI Output",
                            value: summarizeSingleLine(logoutResult.output, 300),
                            inline: false,
                        });
                    }
                    await interaction.reply({
                        embeds: [embed, renderAuthStatusEmbed(authStatus)],
                        flags: ["Ephemeral"],
                    });
                } else {
                    const embed = errorEmbed("Logout Failed");
                    if (logoutResult.error) {
                        embed.addFields({
                            name: "Error",
                            value: logoutResult.error,
                            inline: false,
                        });
                    }
                    if (logoutResult.output) {
                        embed.addFields({
                            name: "CLI Output",
                            value: summarizeSingleLine(logoutResult.output, 300),
                            inline: false,
                        });
                    }
                    await interaction.reply({
                        embeds: [embed, renderAuthStatusEmbed(authStatus)],
                        flags: ["Ephemeral"],
                    });
                }
            } catch (error) {
                const embed = errorEmbed(
                    "Logout Failed",
                    truncateForDiscord(`${formatError(error)}`, 1024),
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
            }
            return;
        }

        if (subcommand === "login") {
            const force =
                interaction.options.getBoolean("force", false) ?? false;
            if (deps.activeAuthLoginProfiles.has(profileId)) {
                const embed = warningEmbed(
                    "Login In Progress",
                    "A login flow is already running for your profile. Wait for it to finish before starting another one.",
                );
                await interaction.reply({
                    embeds: [embed],
                    flags: ["Ephemeral"],
                });
                return;
            }

            if (!force) {
                try {
                    const currentStatus = await readAuthStatus(profileId);
                    if (
                        currentStatus.status.state === "logged_in" &&
                        !currentStatus.status.expired
                    ) {
                        const alreadyEmbed = infoEmbed(
                            "Already Logged In",
                            "Use `/auth login force:true` to re-authorize.",
                        );
                        await interaction.reply({
                            embeds: [
                                alreadyEmbed,
                                renderAuthStatusEmbed(currentStatus),
                            ],
                            flags: ["Ephemeral"],
                        });
                        return;
                    }
                } catch (error) {
                    const embed = errorEmbed(
                        "Auth Status Failed",
                        truncateForDiscord(
                            `Failed to read current auth status: ${formatError(error)}`,
                            1024,
                        ),
                    );
                    await interaction.reply({
                        embeds: [embed],
                        flags: ["Ephemeral"],
                    });
                    return;
                }
            }

            await interaction.deferReply({ ephemeral: true });
            deps.activeAuthLoginProfiles.add(profileId);
            try {
                const startingEmbed = infoEmbed(
                    "Device Authorization",
                    "Starting device authorization...",
                );
                await interaction.editReply({ embeds: [startingEmbed] });
                let lastInfo = {
                    verificationUrl: null as string | null,
                    userCode: null as string | null,
                };
                const loginResult = await runDeviceAuthLogin({
                    profileId,
                    onDeviceAuthInfo: (info) => {
                        if (
                            info.verificationUrl === lastInfo.verificationUrl &&
                            info.userCode === lastInfo.userCode
                        ) {
                            return;
                        }
                        lastInfo = info;
                        void interaction
                            .editReply({
                                embeds: [renderDeviceAuthEmbed(info)],
                            })
                            .catch(() => undefined);
                    },
                });

                if (loginResult.status === "timeout") {
                    const embed = errorEmbed(
                        "Authorization Timed Out",
                        "Device authorization timed out after 16 minutes.",
                    );
                    embed.addFields({
                        name: "What to Try",
                        value: "Run `/auth login` again and verify with `/auth status`.",
                        inline: false,
                    });
                    await interaction.editReply({ embeds: [embed] });
                    return;
                }

                if (loginResult.status === "failed") {
                    const embed = errorEmbed(
                        "Authorization Failed",
                        loginResult.error ?? "Unknown error",
                    );
                    if (
                        loginResult.info.userCode ||
                        loginResult.info.verificationUrl
                    ) {
                        embed.addFields(
                            {
                                name: "Latest Code",
                                value:
                                    loginResult.info.userCode ??
                                    "(not available)",
                                inline: true,
                            },
                            {
                                name: "Verification URL",
                                value:
                                    loginResult.info.verificationUrl ??
                                    "https://auth.openai.com/codex/device",
                                inline: true,
                            },
                        );
                    }
                    if (loginResult.output) {
                        embed.addFields({
                            name: "CLI Output",
                            value: summarizeSingleLine(loginResult.output, 400),
                            inline: false,
                        });
                    }
                    await interaction.editReply({ embeds: [embed] });
                    return;
                }

                const authStatus = await readAuthStatus(profileId);
                const doneEmbed = successEmbed(
                    "Authorization Complete",
                    "Device authorization completed successfully.",
                );
                await interaction.editReply({
                    embeds: [doneEmbed, renderAuthStatusEmbed(authStatus)],
                });
            } catch (error) {
                const embed = errorEmbed(
                    "Login Failed",
                    truncateForDiscord(`${formatError(error)}`, 1024),
                );
                await interaction.editReply({ embeds: [embed] });
            } finally {
                deps.activeAuthLoginProfiles.delete(profileId);
            }
            return;
        }

        await interaction.reply({
            embeds: [warningEmbed("Unknown Subcommand", `Unsupported \`/auth\` subcommand: \`${subcommand}\``)],
            flags: ["Ephemeral"],
        });
    };
}
