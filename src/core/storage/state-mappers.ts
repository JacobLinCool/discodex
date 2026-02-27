import type {
    ApprovalMode,
    ModelReasoningEffort,
    SandboxMode,
    WebSearchMode,
} from "@openai/codex-sdk";
import path from "node:path";
import type {
    AccessAuditLog as DbAccessAuditLog,
    GuildInstallation as DbGuildInstallation,
    ManagerAction as DbManagerAction,
    Project as DbProject,
    ProjectThread as DbProjectThread,
    RunJob as DbRunJob,
    ThreadSetting as DbThreadSetting,
    UserGroupPolicy as DbUserGroupPolicy,
} from "../../generated/prisma/client.js";
import { isCapabilityKey } from "../access-policy.js";
import {
    isApprovalMode,
    isModelReasoningEffort,
    isSandboxMode,
    isWebSearchMode,
} from "../codex-options.js";
import {
    STORAGE_STATUSES,
    type AccessAuditLog,
    type GuildInstallation,
    type ManagerActionRecord,
    type ManagerActionStatus,
    type Project,
    type ProjectStatus,
    type ProjectThread,
    type ProjectThreadStatus,
    type RunJob,
    type RunJobStatus,
    type ThreadSettings,
    type UserGroupPolicy,
} from "./state-types.js";

// Shared mapping/parsing helpers for translating between Prisma rows and runtime types.
export function toSqliteDatasourceUrl(dbPath: string) {
    const resolved = path.resolve(dbPath).replace(/\\/g, "/");
    if (resolved.startsWith("/")) {
        return `file:${resolved}`;
    }
    return `file:/${resolved}`;
}

export function toDbTimestamp(valueMs: number) {
    return Math.floor(valueMs / 1000);
}

function fromDbTimestamp(value: number | null): number | null {
    if (value === null) return null;
    return value * 1000;
}

function fromDbTimestampRequired(value: number): number {
    return value * 1000;
}

function formatInvalidValue(value: unknown) {
    if (typeof value === "string") {
        return JSON.stringify(value);
    }
    if (value === null) {
        return "null";
    }
    if (value === undefined) {
        return "undefined";
    }
    return JSON.stringify(value);
}

function parseStringArray(
    value: string | null | undefined,
    fieldName: string,
    options?: { allowMissing?: boolean },
): string[] {
    if (value === null || value === undefined) {
        if (options?.allowMissing) {
            return [];
        }
        throw new Error(
            `Invalid ${fieldName}: expected JSON string array, got ${formatInvalidValue(value)}`,
        );
    }

    try {
        const parsed = JSON.parse(value) as unknown;
        if (!Array.isArray(parsed)) {
            throw new Error(
                `Invalid ${fieldName}: expected JSON array, got ${formatInvalidValue(parsed)}`,
            );
        }

        for (const entry of parsed) {
            if (typeof entry !== "string") {
                throw new Error(
                    `Invalid ${fieldName}: expected all entries to be string, got ${formatInvalidValue(entry)}`,
                );
            }
        }

        return parsed;
    } catch (error) {
        if (error instanceof Error && error.message.startsWith("Invalid ")) {
            throw error;
        }
        throw new Error(
            `Invalid ${fieldName}: failed to parse JSON array from ${formatInvalidValue(value)}`,
        );
    }
}

function parseModelReasoningEffort(
    value: string | null,
    fieldName: string,
): ModelReasoningEffort | null {
    if (!value) return null;
    if (!isModelReasoningEffort(value)) {
        throw new Error(
            `Invalid ${fieldName}: unsupported reasoning effort ${formatInvalidValue(value)}`,
        );
    }
    return value;
}

function parseApprovalMode(
    value: string | null,
    fieldName: string,
): ApprovalMode | null {
    if (!value) return null;
    if (!isApprovalMode(value)) {
        throw new Error(
            `Invalid ${fieldName}: unsupported approval mode ${formatInvalidValue(value)}`,
        );
    }
    return value;
}

function parseSandboxMode(
    value: string | null,
    fieldName: string,
): SandboxMode | null {
    if (!value) return null;
    if (!isSandboxMode(value)) {
        throw new Error(
            `Invalid ${fieldName}: unsupported sandbox mode ${formatInvalidValue(value)}`,
        );
    }
    return value;
}

function parseWebSearchMode(
    value: string | null,
    fieldName: string,
): WebSearchMode | null {
    if (!value) return null;
    if (!isWebSearchMode(value)) {
        throw new Error(
            `Invalid ${fieldName}: unsupported web search mode ${formatInvalidValue(value)}`,
        );
    }
    return value;
}

export function isRunJobStatus(value: string): value is RunJobStatus {
    return (
        STORAGE_STATUSES.ALLOWED_JOB_STATUSES as readonly string[]
    ).includes(value);
}

export function isProjectStatus(value: string): value is ProjectStatus {
    return (
        STORAGE_STATUSES.ALLOWED_PROJECT_STATUSES as readonly string[]
    ).includes(value);
}

export function isProjectThreadStatus(
    value: string,
): value is ProjectThreadStatus {
    return (
        STORAGE_STATUSES.ALLOWED_PROJECT_THREAD_STATUSES as readonly string[]
    ).includes(value);
}

export function isManagerActionStatus(
    value: string,
): value is ManagerActionStatus {
    return (
        STORAGE_STATUSES.ALLOWED_MANAGER_ACTION_STATUSES as readonly string[]
    ).includes(value);
}

export function toGuildInstallation(
    row: DbGuildInstallation,
): GuildInstallation {
    return {
        guildId: row.guildId,
        categoryId: row.categoryId,
        managerChannelId: row.managerChannelId,
        managerCodexThreadId: row.managerCodexThreadId,
        managerDebugEnabled: row.managerDebugEnabled,
        adminRoleId: row.adminRoleId,
        userRoleId: row.userRoleId,
        createdAt: fromDbTimestampRequired(row.createdAt),
        updatedAt: fromDbTimestampRequired(row.updatedAt),
    };
}

export function toUserGroupPolicy(row: DbUserGroupPolicy): UserGroupPolicy {
    return {
        guildId: row.guildId,
        allowThreadChat: row.allowThreadChat,
        allowThreadSettingsView: row.allowThreadSettingsView,
        allowThreadSettingsSet: row.allowThreadSettingsSet,
        allowThreadPauseResume: row.allowThreadPauseResume,
        allowThreadResetContext: row.allowThreadResetContext,
        allowManagerUse: row.allowManagerUse,
        allowManagerMutate: row.allowManagerMutate,
        allowManagerDebugToggle: row.allowManagerDebugToggle,
        allowAuthManageSelf: row.allowAuthManageSelf,
        updatedBy: row.updatedBy,
        updatedAt: fromDbTimestampRequired(row.updatedAt),
    };
}

export function toProject(row: DbProject): Project {
    return {
        id: row.id,
        guildId: row.guildId,
        channelId: row.channelId,
        name: row.name,
        slug: row.slug,
        workspaceId: row.workspaceId,
        status: row.status as ProjectStatus,
        defaultModel: row.defaultModel,
        defaultReasoningEffort: parseModelReasoningEffort(
            row.defaultReasoningEffort,
            "projects.default_reasoning_effort",
        ),
        defaultApprovalPolicy: parseApprovalMode(
            row.defaultApprovalPolicy,
            "projects.default_approval_policy",
        ),
        defaultSandboxMode: parseSandboxMode(
            row.defaultSandboxMode,
            "projects.default_sandbox_mode",
        ),
        defaultWebSearchMode: parseWebSearchMode(
            row.defaultWebSearchMode,
            "projects.default_web_search_mode",
        ),
        defaultNetworkAccessEnabled: row.defaultNetworkAccessEnabled,
        createdBy: row.createdBy,
        createdAt: fromDbTimestampRequired(row.createdAt),
        updatedAt: fromDbTimestampRequired(row.updatedAt),
        archivedAt: fromDbTimestamp(row.archivedAt),
    };
}

export function toProjectThread(row: DbProjectThread): ProjectThread {
    return {
        discordThreadId: row.discordThreadId,
        guildId: row.guildId,
        projectId: row.projectId,
        parentChannelId: row.parentChannelId,
        codexThreadId: row.codexThreadId,
        status: row.status as ProjectThreadStatus,
        createdBy: row.createdBy,
        createdAt: fromDbTimestampRequired(row.createdAt),
        updatedAt: fromDbTimestampRequired(row.updatedAt),
        lastMessageAt: fromDbTimestamp(row.lastMessageAt),
    };
}

export function toThreadSettings(row: DbThreadSetting): ThreadSettings {
    return {
        discordThreadId: row.discordThreadId,
        model: row.model,
        reasoningEffort: parseModelReasoningEffort(
            row.reasoningEffort,
            "thread_settings.reasoning_effort",
        ),
        approvalPolicy: parseApprovalMode(
            row.approvalPolicy,
            "thread_settings.approval_policy",
        ),
        sandboxMode: parseSandboxMode(
            row.sandboxMode,
            "thread_settings.sandbox_mode",
        ),
        webSearchMode: parseWebSearchMode(
            row.webSearchMode,
            "thread_settings.web_search_mode",
        ),
        networkAccessEnabled: row.networkAccessEnabled,
        worktreeName: row.worktreeName,
        additionalDirectories: parseStringArray(
            row.additionalDirectoriesJson,
            "thread_settings.additional_directories_json",
        ),
        updatedBy: row.updatedBy,
        updatedAt: fromDbTimestampRequired(row.updatedAt),
    };
}

export function toRunJob(row: DbRunJob): RunJob {
    return {
        id: row.id,
        guildId: row.guildId,
        channelId: row.channelId,
        discordThreadId: row.discordThreadId,
        messageId: row.messageId,
        authorId: row.authorId,
        status: row.status as RunJobStatus,
        attemptCount: row.attemptCount,
        responseMessageIds: parseStringArray(
            row.responseMessageIds,
            "run_jobs.response_message_ids",
            { allowMissing: true },
        ),
        errorMessage: row.errorMessage,
        createdAt: fromDbTimestampRequired(row.createdAt),
        updatedAt: fromDbTimestampRequired(row.updatedAt),
        startedAt: fromDbTimestamp(row.startedAt),
        finishedAt: fromDbTimestamp(row.finishedAt),
    };
}

export function toManagerActionRecord(
    row: DbManagerAction,
): ManagerActionRecord {
    return {
        id: row.id,
        guildId: row.guildId,
        requestedBy: row.requestedBy,
        requestMessageId: row.requestMessageId,
        planJson: row.planJson,
        status: row.status as ManagerActionStatus,
        confirmationMessageId: row.confirmationMessageId,
        errorMessage: row.errorMessage,
        createdAt: fromDbTimestampRequired(row.createdAt),
        updatedAt: fromDbTimestampRequired(row.updatedAt),
        expiresAt: fromDbTimestampRequired(row.expiresAt),
        executedAt: fromDbTimestamp(row.executedAt),
    };
}

export function toAccessAuditLog(row: DbAccessAuditLog): AccessAuditLog {
    if (!isCapabilityKey(row.capability)) {
        throw new Error(
            `Invalid access_audit_logs.capability: ${formatInvalidValue(row.capability)}`,
        );
    }
    return {
        id: row.id,
        guildId: row.guildId,
        actorId: row.actorId,
        capability: row.capability,
        allowed: row.allowed,
        source: row.source,
        context: row.context,
        createdAt: fromDbTimestampRequired(row.createdAt),
    };
}

export function parseThreadSettingState(row: {
    reasoningEffort: string | null;
    approvalPolicy: string | null;
    sandboxMode: string | null;
    webSearchMode: string | null;
    networkAccessEnabled: boolean | null;
    worktreeName: string | null;
    additionalDirectoriesJson: string | null;
    model: string | null;
}) {
    return {
        model: row.model,
        reasoningEffort: parseModelReasoningEffort(
            row.reasoningEffort,
            "thread_settings.reasoning_effort",
        ),
        approvalPolicy: parseApprovalMode(
            row.approvalPolicy,
            "thread_settings.approval_policy",
        ),
        sandboxMode: parseSandboxMode(
            row.sandboxMode,
            "thread_settings.sandbox_mode",
        ),
        webSearchMode: parseWebSearchMode(
            row.webSearchMode,
            "thread_settings.web_search_mode",
        ),
        networkAccessEnabled: row.networkAccessEnabled,
        worktreeName: row.worktreeName,
        additionalDirectories: parseStringArray(
            row.additionalDirectoriesJson,
            "thread_settings.additional_directories_json",
        ),
    };
}
