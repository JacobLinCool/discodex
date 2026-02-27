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

    function renderAuthStatusMessage(input: {
        profileId: string;
        authFilePath: string;
        status: AuthStatus;
    }) {
        const lines = [
            "Auth status:",
            `- profile_id: ${input.profileId}`,
            `- auth_file: ${input.authFilePath}`,
        ];

        if (input.status.state === "not_logged_in") {
            lines.push("- status: not_logged_in");
            lines.push(
                `- detail: ${
                    input.status.reason === "missing_auth_file"
                        ? "auth.json file not found"
                        : "access_token missing in auth.json"
                }`,
            );
            return truncateForDiscord(lines.join("\n"), 1800);
        }

        if (input.status.state === "invalid_auth_file") {
            lines.push("- status: auth_file_invalid");
            lines.push(`- detail: ${input.status.reason}`);
            return truncateForDiscord(lines.join("\n"), 1800);
        }

        lines.push(
            `- status: ${input.status.expired ? "logged_in (token expired)" : "logged_in"}`,
        );
        lines.push(`- email: ${input.status.email ?? "unknown"}`);
        lines.push(`- plan: ${input.status.planType ?? "unknown"}`);
        lines.push(`- account_id: ${input.status.accountId ?? "unknown"}`);
        lines.push(
            `- access_token_expires_at: ${input.status.expiresAtIso ?? "unknown"}`,
        );
        if (input.status.expired) {
            lines.push(
                "- recommendation: run `/auth login force:true` and verify with `/auth status`.",
            );
        }

        return truncateForDiscord(lines.join("\n"), 1800);
    }

    function renderDeviceAuthInstructions(input: {
        verificationUrl: string | null;
        userCode: string | null;
    }) {
        const lines = ["Device authorization is waiting for verification."];
        lines.push(
            `1. Open: ${input.verificationUrl ?? "https://auth.openai.com/codex/device"}`,
        );
        lines.push(
            `2. Enter code: ${
                input.userCode
                    ? `\`${input.userCode}\``
                    : "(waiting for device code...)"
            }`,
        );
        lines.push("");
        lines.push(
            "This message will update automatically after login succeeds or fails.",
        );
        return truncateForDiscord(lines.join("\n"), 1800);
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
            await interaction.reply({
                content:
                    "Auth commands are disabled when `DISCODEX_MULTI_USER_ENABLED=false` and `DISCODEX_USE_SYSTEM_CODEX_HOME=true`.",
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
            await interaction.reply({
                content: `No bot permission for \`auth_manage_self\`: ${decision.reason}`,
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
                    content: renderAuthStatusMessage(authStatus),
                    flags: ["Ephemeral"],
                });
            } catch (error) {
                await interaction.reply({
                    content: truncateForDiscord(
                        `Failed to read auth status: ${formatError(error)}`,
                    ),
                    flags: ["Ephemeral"],
                });
            }
            return;
        }

        if (subcommand === "logout") {
            if (deps.activeAuthLoginProfiles.has(profileId)) {
                await interaction.reply({
                    content:
                        "A login flow is already running for your profile. Wait for it to finish before logout.",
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
                const lines = [
                    logoutResult.ok ? "Logout completed." : "Logout failed.",
                ];
                if (logoutResult.output) {
                    lines.push(
                        `- cli: ${summarizeSingleLine(logoutResult.output, 300)}`,
                    );
                }
                if (!logoutResult.ok && logoutResult.error) {
                    lines.push(`- error: ${logoutResult.error}`);
                }
                lines.push("");
                lines.push(renderAuthStatusMessage(authStatus));

                await interaction.reply({
                    content: truncateForDiscord(lines.join("\n"), 1800),
                    flags: ["Ephemeral"],
                });
            } catch (error) {
                await interaction.reply({
                    content: truncateForDiscord(
                        `Logout failed: ${formatError(error)}`,
                    ),
                    flags: ["Ephemeral"],
                });
            }
            return;
        }

        if (subcommand === "login") {
            const force =
                interaction.options.getBoolean("force", false) ?? false;
            if (deps.activeAuthLoginProfiles.has(profileId)) {
                await interaction.reply({
                    content:
                        "A login flow is already running for your profile. Wait for it to finish before starting another one.",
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
                        await interaction.reply({
                            content: truncateForDiscord(
                                [
                                    "Already logged in. Use `/auth login force:true` to re-authorize.",
                                    "",
                                    renderAuthStatusMessage(currentStatus),
                                ].join("\n"),
                            ),
                            flags: ["Ephemeral"],
                        });
                        return;
                    }
                } catch (error) {
                    await interaction.reply({
                        content: truncateForDiscord(
                            `Failed to read current auth status: ${formatError(error)}`,
                        ),
                        flags: ["Ephemeral"],
                    });
                    return;
                }
            }

            await interaction.deferReply({ ephemeral: true });
            deps.activeAuthLoginProfiles.add(profileId);
            try {
                await interaction.editReply("Starting device authorization...");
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
                            .editReply(renderDeviceAuthInstructions(info))
                            .catch(() => undefined);
                    },
                });

                if (loginResult.status === "timeout") {
                    await interaction.editReply(
                        truncateForDiscord(
                            [
                                "Device authorization timed out after 16 minutes.",
                                "Run `/auth login` again and verify with `/auth status`.",
                            ].join("\n"),
                        ),
                    );
                    return;
                }

                if (loginResult.status === "failed") {
                    const lines = [
                        "Device authorization failed.",
                        `- error: ${loginResult.error ?? "unknown error"}`,
                    ];
                    if (
                        loginResult.info.userCode ||
                        loginResult.info.verificationUrl
                    ) {
                        lines.push(
                            `- latest_code: ${
                                loginResult.info.userCode ?? "(not available)"
                            }`,
                        );
                        lines.push(
                            `- verification_url: ${
                                loginResult.info.verificationUrl ??
                                "https://auth.openai.com/codex/device"
                            }`,
                        );
                    }
                    if (loginResult.output) {
                        lines.push(
                            `- cli: ${summarizeSingleLine(loginResult.output, 400)}`,
                        );
                    }
                    await interaction.editReply(
                        truncateForDiscord(lines.join("\n"), 1800),
                    );
                    return;
                }

                const authStatus = await readAuthStatus(profileId);
                await interaction.editReply(
                    truncateForDiscord(
                        [
                            "Device authorization completed.",
                            "",
                            renderAuthStatusMessage(authStatus),
                        ].join("\n"),
                        1800,
                    ),
                );
            } catch (error) {
                await interaction.editReply(
                    truncateForDiscord(
                        `Login failed: ${formatError(error)}`,
                        1800,
                    ),
                );
            } finally {
                deps.activeAuthLoginProfiles.delete(profileId);
            }
            return;
        }

        await interaction.reply({
            content: `Unsupported /auth subcommand: ${subcommand}`,
            flags: ["Ephemeral"],
        });
    };
}
