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

const managerActionSchema = z.discriminatedUnion("type", [
    z
        .object({
            type: z.literal("create_project"),
            project_name: z.string().trim().min(1),
            workspace_path: z.string().trim().min(1),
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
    required: ["kind", "actions", "requires_confirmation"],
    properties: {
        kind: {
            type: "string",
            enum: ["reply", "propose_actions"],
        },
        reply: {
            type: "string",
        },
        actions: {
            type: "array",
            items: {
                oneOf: [
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type", "project_name", "workspace_path"],
                        properties: {
                            type: { type: "string", const: "create_project" },
                            project_name: { type: "string" },
                            workspace_path: { type: "string" },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type", "new_name"],
                        properties: {
                            type: { type: "string", const: "rename_project" },
                            channel_id: { type: "string" },
                            project_name: { type: "string" },
                            new_name: { type: "string" },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type"],
                        properties: {
                            type: { type: "string", const: "archive_project" },
                            channel_id: { type: "string" },
                            project_name: { type: "string" },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type"],
                        properties: {
                            type: { type: "string", const: "restore_project" },
                            channel_id: { type: "string" },
                            project_name: { type: "string" },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type"],
                        properties: {
                            type: { type: "string", const: "list_projects" },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type", "defaults"],
                        properties: {
                            type: {
                                type: "string",
                                const: "set_project_defaults",
                            },
                            channel_id: { type: "string" },
                            project_name: { type: "string" },
                            defaults: {
                                type: "object",
                                additionalProperties: false,
                                properties: {
                                    model: { type: "string" },
                                    reasoning_effort: {
                                        type: "string",
                                        enum: [...REASONING_EFFORT_VALUES],
                                    },
                                    approval_policy: {
                                        type: "string",
                                        enum: [...APPROVAL_POLICY_VALUES],
                                    },
                                    sandbox_mode: {
                                        type: "string",
                                        enum: [...SANDBOX_MODE_VALUES],
                                    },
                                    web_search_mode: {
                                        type: "string",
                                        enum: [...WEB_SEARCH_MODE_VALUES],
                                    },
                                    network_access_enabled: { type: "boolean" },
                                },
                            },
                        },
                    },
                    {
                        type: "object",
                        additionalProperties: false,
                        required: ["type"],
                        properties: {
                            type: { type: "string", const: "show_status" },
                        },
                    },
                ],
            },
        },
        requires_confirmation: {
            type: "boolean",
        },
        clarification_question: {
            type: "string",
        },
    },
} as const;

export function parseManagerPlan(raw: string): ManagerPlan {
    const parsed = JSON.parse(raw) as unknown;
    return managerPlanSchema.parse(parsed);
}

export function isMutatingAction(action: ManagerAction): boolean {
    return (
        action.type === "create_project" ||
        action.type === "rename_project" ||
        action.type === "archive_project" ||
        action.type === "restore_project" ||
        action.type === "set_project_defaults"
    );
}
