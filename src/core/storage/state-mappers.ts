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

function parseStringArray(value: string | null | undefined): string[] {
    if (!value) return [];
    try {
        const parsed = JSON.parse(value) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (entry): entry is string => typeof entry === "string",
        );
    } catch {
        return [];
    }
}

function parseModelReasoningEffort(
    value: string | null,
): ModelReasoningEffort | null {
    if (!value) return null;
    return isModelReasoningEffort(value) ? value : null;
}

function parseApprovalMode(value: string | null): ApprovalMode | null {
    if (!value) return null;
    return isApprovalMode(value) ? value : null;
}

function parseSandboxMode(value: string | null): SandboxMode | null {
    if (!value) return null;
    return isSandboxMode(value) ? value : null;
}

function parseWebSearchMode(value: string | null): WebSearchMode | null {
    if (!value) return null;
    return isWebSearchMode(value) ? value : null;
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
        workspacePath: row.workspacePath,
        status: row.status as ProjectStatus,
        defaultModel: row.defaultModel,
        defaultReasoningEffort: parseModelReasoningEffort(
            row.defaultReasoningEffort,
        ),
        defaultApprovalPolicy: parseApprovalMode(row.defaultApprovalPolicy),
        defaultSandboxMode: parseSandboxMode(row.defaultSandboxMode),
        defaultWebSearchMode: parseWebSearchMode(row.defaultWebSearchMode),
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
        reasoningEffort: parseModelReasoningEffort(row.reasoningEffort),
        approvalPolicy: parseApprovalMode(row.approvalPolicy),
        sandboxMode: parseSandboxMode(row.sandboxMode),
        webSearchMode: parseWebSearchMode(row.webSearchMode),
        networkAccessEnabled: row.networkAccessEnabled,
        workspaceOverridePath: row.workspaceOverridePath,
        additionalDirectories: parseStringArray(row.additionalDirectoriesJson),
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
        responseMessageIds: parseStringArray(row.responseMessageIds),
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
    const capability = isCapabilityKey(row.capability)
        ? row.capability
        : "thread_chat";
    return {
        id: row.id,
        guildId: row.guildId,
        actorId: row.actorId,
        capability,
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
    workspaceOverridePath: string | null;
    additionalDirectoriesJson: string | null;
    model: string | null;
}) {
    return {
        model: row.model,
        reasoningEffort: parseModelReasoningEffort(row.reasoningEffort),
        approvalPolicy: parseApprovalMode(row.approvalPolicy),
        sandboxMode: parseSandboxMode(row.sandboxMode),
        webSearchMode: parseWebSearchMode(row.webSearchMode),
        networkAccessEnabled: row.networkAccessEnabled,
        workspaceOverridePath: row.workspaceOverridePath,
        additionalDirectories: parseStringArray(row.additionalDirectoriesJson),
    };
}
