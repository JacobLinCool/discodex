import { z } from "zod";
import {
    APPROVAL_POLICY_VALUES,
    REASONING_EFFORT_VALUES,
    SANDBOX_MODE_VALUES,
    WEB_SEARCH_MODE_VALUES,
} from "../codex-options.js";

const projectDefaultsSchema = z
    .object({
        model: z.string().trim().min(1).optional(),
        reasoning_effort: z.enum(REASONING_EFFORT_VALUES).optional(),
        approval_policy: z.enum(APPROVAL_POLICY_VALUES).optional(),
        sandbox_mode: z.enum(SANDBOX_MODE_VALUES).optional(),
        web_search_mode: z.enum(WEB_SEARCH_MODE_VALUES).optional(),
        network_access_enabled: z.boolean().optional(),
    })
    .strict();

const MANAGER_ACTION_TYPE_VALUES = [
    "create_project",
    "create_worktree",
    "list_worktrees",
    "delete_worktree",
    "rename_project",
    "archive_project",
    "restore_project",
    "list_projects",
    "set_project_defaults",
    "show_status",
] as const;

const MANAGER_PLAN_REQUIRED_KEYS = [
    "kind",
    "reply",
    "actions",
    "requires_confirmation",
    "clarification_question",
] as const;

const MANAGER_ACTION_REQUIRED_KEYS = [
    "type",
    "channel_id",
    "project_name",
    "new_name",
    "defaults",
    "repository_source",
    "clone_url",
    "clone_branch",
    "worktree_name",
    "branch_name",
    "start_ref",
] as const;

const MANAGER_DEFAULTS_REQUIRED_KEYS = [
    "model",
    "reasoning_effort",
    "approval_policy",
    "sandbox_mode",
    "web_search_mode",
    "network_access_enabled",
] as const;

const managerActionSchema = z.discriminatedUnion("type", [
    z
        .object({
            type: z.literal("create_project"),
            project_name: z.string().trim().min(1),
            repository_source: z.enum(["init", "clone"]),
            clone_url: z.string().trim().min(1).optional(),
            clone_branch: z.string().trim().min(1).optional(),
        })
        .strict()
        .superRefine((action, context) => {
            if (
                action.repository_source === "clone" &&
                !action.clone_url?.trim()
            ) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    message:
                        "clone_url is required when repository_source is clone",
                    path: ["clone_url"],
                });
            }
        }),
    z
        .object({
            type: z.literal("create_worktree"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
            worktree_name: z.string().trim().min(1),
            branch_name: z.string().trim().min(1),
            start_ref: z.string().trim().min(1).optional(),
        })
        .strict(),
    z
        .object({
            type: z.literal("list_worktrees"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
        })
        .strict(),
    z
        .object({
            type: z.literal("delete_worktree"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
            worktree_name: z.string().trim().min(1),
        })
        .strict(),
    z
        .object({
            type: z.literal("rename_project"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
            new_name: z.string().trim().min(1),
        })
        .strict(),
    z
        .object({
            type: z.literal("archive_project"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
        })
        .strict(),
    z
        .object({
            type: z.literal("restore_project"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
        })
        .strict(),
    z
        .object({
            type: z.literal("list_projects"),
        })
        .strict(),
    z
        .object({
            type: z.literal("set_project_defaults"),
            channel_id: z.string().trim().min(1).optional(),
            project_name: z.string().trim().min(1).optional(),
            defaults: projectDefaultsSchema,
        })
        .strict(),
    z
        .object({
            type: z.literal("show_status"),
        })
        .strict(),
]);

export const managerPlanSchema = z
    .object({
        kind: z.enum(["reply", "propose_actions"]),
        reply: z.string().optional(),
        actions: z.array(managerActionSchema).default([]),
        requires_confirmation: z.boolean().default(false),
        clarification_question: z.string().optional(),
    })
    .strict();

export type ManagerAction = z.infer<typeof managerActionSchema>;
export type ManagerPlan = z.infer<typeof managerPlanSchema>;

export const managerOutputSchema = {
    type: "object",
    additionalProperties: false,
    required: [...MANAGER_PLAN_REQUIRED_KEYS],
    properties: {
        kind: {
            type: "string",
            enum: ["reply", "propose_actions"],
        },
        reply: {
            type: ["string", "null"],
        },
        actions: {
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: [...MANAGER_ACTION_REQUIRED_KEYS],
                properties: {
                    type: {
                        type: "string",
                        enum: [...MANAGER_ACTION_TYPE_VALUES],
                    },
                    channel_id: { type: ["string", "null"] },
                    project_name: { type: ["string", "null"] },
                    new_name: { type: ["string", "null"] },
                    defaults: {
                        type: ["object", "null"],
                        additionalProperties: false,
                        required: [...MANAGER_DEFAULTS_REQUIRED_KEYS],
                        properties: {
                            model: { type: ["string", "null"] },
                            reasoning_effort: {
                                type: ["string", "null"],
                                enum: [...REASONING_EFFORT_VALUES],
                            },
                            approval_policy: {
                                type: ["string", "null"],
                                enum: [...APPROVAL_POLICY_VALUES],
                            },
                            sandbox_mode: {
                                type: ["string", "null"],
                                enum: [...SANDBOX_MODE_VALUES],
                            },
                            web_search_mode: {
                                type: ["string", "null"],
                                enum: [...WEB_SEARCH_MODE_VALUES],
                            },
                            network_access_enabled: {
                                type: ["boolean", "null"],
                            },
                        },
                    },
                    repository_source: {
                        type: ["string", "null"],
                        enum: ["init", "clone", null],
                    },
                    clone_url: { type: ["string", "null"] },
                    clone_branch: { type: ["string", "null"] },
                    worktree_name: { type: ["string", "null"] },
                    branch_name: { type: ["string", "null"] },
                    start_ref: { type: ["string", "null"] },
                },
            },
        },
        requires_confirmation: {
            type: "boolean",
        },
        clarification_question: {
            type: ["string", "null"],
        },
    },
} as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return undefined;
    }
    return value as Record<string, unknown>;
}

function copyNonNullField(
    target: Record<string, unknown>,
    source: Record<string, unknown>,
    key: string,
) {
    const value = source[key];
    if (value !== null && value !== undefined) {
        target[key] = value;
    }
}

function sanitizeDefaults(value: unknown): unknown {
    const defaults = asRecord(value);
    if (!defaults) return value;

    const normalized: Record<string, unknown> = {};
    copyNonNullField(normalized, defaults, "model");
    copyNonNullField(normalized, defaults, "reasoning_effort");
    copyNonNullField(normalized, defaults, "approval_policy");
    copyNonNullField(normalized, defaults, "sandbox_mode");
    copyNonNullField(normalized, defaults, "web_search_mode");
    copyNonNullField(normalized, defaults, "network_access_enabled");
    return normalized;
}

function sanitizeAction(value: unknown): unknown {
    const action = asRecord(value);
    if (!action) return value;

    const actionType = action.type;
    if (typeof actionType !== "string") return value;

    const normalized: Record<string, unknown> = { type: actionType };

    switch (actionType) {
        case "create_project":
            copyNonNullField(normalized, action, "project_name");
            copyNonNullField(normalized, action, "repository_source");
            copyNonNullField(normalized, action, "clone_url");
            copyNonNullField(normalized, action, "clone_branch");
            return normalized;
        case "create_worktree":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            copyNonNullField(normalized, action, "worktree_name");
            copyNonNullField(normalized, action, "branch_name");
            copyNonNullField(normalized, action, "start_ref");
            return normalized;
        case "list_worktrees":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            return normalized;
        case "delete_worktree":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            copyNonNullField(normalized, action, "worktree_name");
            return normalized;
        case "rename_project":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            copyNonNullField(normalized, action, "new_name");
            return normalized;
        case "archive_project":
        case "restore_project":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            return normalized;
        case "set_project_defaults":
            copyNonNullField(normalized, action, "channel_id");
            copyNonNullField(normalized, action, "project_name");
            if (action.defaults !== null && action.defaults !== undefined) {
                normalized.defaults = sanitizeDefaults(action.defaults);
            }
            return normalized;
        case "list_projects":
        case "show_status":
            return normalized;
        default:
            return value;
    }
}

function sanitizeManagerPlanInput(value: unknown): unknown {
    const plan = asRecord(value);
    if (!plan) return value;

    const normalized: Record<string, unknown> = { ...plan };
    if (normalized.reply === null) {
        delete normalized.reply;
    }
    if (normalized.clarification_question === null) {
        delete normalized.clarification_question;
    }
    if (Array.isArray(normalized.actions)) {
        normalized.actions = normalized.actions.map((action) =>
            sanitizeAction(action),
        );
    }
    return normalized;
}

export function parseManagerPlan(raw: string): ManagerPlan {
    const parsed = JSON.parse(raw) as unknown;
    return managerPlanSchema.parse(sanitizeManagerPlanInput(parsed));
}

export function isMutatingAction(action: ManagerAction): boolean {
    return (
        action.type === "create_project" ||
        action.type === "create_worktree" ||
        action.type === "delete_worktree" ||
        action.type === "rename_project" ||
        action.type === "archive_project" ||
        action.type === "restore_project" ||
        action.type === "set_project_defaults"
    );
}
