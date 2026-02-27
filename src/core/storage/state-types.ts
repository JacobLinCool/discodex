import type {
    ApprovalMode,
    ModelReasoningEffort,
    SandboxMode,
    WebSearchMode,
} from "@openai/codex-sdk";
import type { CapabilityKey, UserPolicy } from "../access-policy.js";

// Canonical storage-facing types used across Discord runtime and persistence.
const ALLOWED_JOB_STATUSES = [
    "pending",
    "processing",
    "done",
    "failed",
] as const;
const ALLOWED_PROJECT_STATUSES = ["active", "archived"] as const;
const ALLOWED_PROJECT_THREAD_STATUSES = [
    "active",
    "paused",
    "archived",
] as const;
const ALLOWED_MANAGER_ACTION_STATUSES = [
    "pending_confirmation",
    "confirmed",
    "rejected",
    "executed",
    "failed",
    "expired",
] as const;

export type RunJobStatus = (typeof ALLOWED_JOB_STATUSES)[number];
export type ProjectStatus = (typeof ALLOWED_PROJECT_STATUSES)[number];
export type ProjectThreadStatus =
    (typeof ALLOWED_PROJECT_THREAD_STATUSES)[number];
export type ManagerActionStatus =
    (typeof ALLOWED_MANAGER_ACTION_STATUSES)[number];

export interface GuildInstallation {
    guildId: string;
    categoryId: string;
    managerChannelId: string;
    managerCodexThreadId: string | null;
    managerDebugEnabled: boolean;
    adminRoleId: string;
    userRoleId: string;
    createdAt: number;
    updatedAt: number;
}

export interface UserGroupPolicy extends UserPolicy {
    guildId: string;
    updatedBy: string;
    updatedAt: number;
}

export interface AccessAuditLog {
    id: number;
    guildId: string;
    actorId: string;
    capability: CapabilityKey;
    allowed: boolean;
    source: string;
    context: string;
    createdAt: number;
}

export interface Project {
    id: number;
    guildId: string;
    channelId: string;
    name: string;
    slug: string;
    workspacePath: string;
    status: ProjectStatus;
    defaultModel: string | null;
    defaultReasoningEffort: ModelReasoningEffort | null;
    defaultApprovalPolicy: ApprovalMode | null;
    defaultSandboxMode: SandboxMode | null;
    defaultWebSearchMode: WebSearchMode | null;
    defaultNetworkAccessEnabled: boolean;
    createdBy: string;
    createdAt: number;
    updatedAt: number;
    archivedAt: number | null;
}

export interface ProjectThread {
    discordThreadId: string;
    guildId: string;
    projectId: number;
    parentChannelId: string;
    codexThreadId: string | null;
    status: ProjectThreadStatus;
    createdBy: string;
    createdAt: number;
    updatedAt: number;
    lastMessageAt: number | null;
}

export interface ThreadSettings {
    discordThreadId: string;
    model: string | null;
    reasoningEffort: ModelReasoningEffort | null;
    approvalPolicy: ApprovalMode | null;
    sandboxMode: SandboxMode | null;
    webSearchMode: WebSearchMode | null;
    networkAccessEnabled: boolean | null;
    workspaceOverridePath: string | null;
    additionalDirectories: string[];
    updatedBy: string;
    updatedAt: number;
}

export interface RunJob {
    id: number;
    guildId: string;
    channelId: string;
    discordThreadId: string;
    messageId: string;
    authorId: string;
    status: RunJobStatus;
    attemptCount: number;
    responseMessageIds: string[];
    errorMessage: string | null;
    createdAt: number;
    updatedAt: number;
    startedAt: number | null;
    finishedAt: number | null;
}

export interface ManagerActionRecord {
    id: number;
    guildId: string;
    requestedBy: string;
    requestMessageId: string;
    planJson: string;
    status: ManagerActionStatus;
    confirmationMessageId: string | null;
    errorMessage: string | null;
    createdAt: number;
    updatedAt: number;
    expiresAt: number;
    executedAt: number | null;
}

export interface CreateProjectInput {
    guildId: string;
    channelId: string;
    name: string;
    slug: string;
    workspacePath: string;
    createdBy: string;
    defaultModel?: string | null;
    defaultReasoningEffort?: ModelReasoningEffort | null;
    defaultApprovalPolicy?: ApprovalMode | null;
    defaultSandboxMode?: SandboxMode | null;
    defaultWebSearchMode?: WebSearchMode | null;
    defaultNetworkAccessEnabled?: boolean;
}

export interface EnsureProjectThreadInput {
    discordThreadId: string;
    guildId: string;
    projectId: number;
    parentChannelId: string;
    createdBy: string;
}

export interface SetThreadSettingsInput {
    discordThreadId: string;
    updatedBy: string;
    model?: string | null;
    reasoningEffort?: ModelReasoningEffort | null;
    approvalPolicy?: ApprovalMode | null;
    sandboxMode?: SandboxMode | null;
    webSearchMode?: WebSearchMode | null;
    networkAccessEnabled?: boolean | null;
    workspaceOverridePath?: string | null;
    additionalDirectories?: string[];
}

export interface AddRunJobInput {
    guildId: string;
    channelId: string;
    discordThreadId: string;
    messageId: string;
    authorId: string;
}

export interface CreateManagerActionInput {
    guildId: string;
    requestedBy: string;
    requestMessageId: string;
    planJson: string;
    expiresAt: number;
}

export interface UpsertUserGroupPolicyInput {
    guildId: string;
    updatedBy: string;
    allowThreadChat?: boolean;
    allowThreadSettingsView?: boolean;
    allowThreadSettingsSet?: boolean;
    allowThreadPauseResume?: boolean;
    allowThreadResetContext?: boolean;
    allowManagerUse?: boolean;
    allowManagerMutate?: boolean;
    allowManagerDebugToggle?: boolean;
    allowAuthManageSelf?: boolean;
}

export interface SetGuildRoleMappingInput {
    guildId: string;
    adminRoleId?: string;
    userRoleId?: string;
}

export const STORAGE_STATUSES = {
    ALLOWED_JOB_STATUSES,
    ALLOWED_PROJECT_STATUSES,
    ALLOWED_PROJECT_THREAD_STATUSES,
    ALLOWED_MANAGER_ACTION_STATUSES,
} as const;
