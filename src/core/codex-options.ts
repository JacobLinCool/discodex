import type {
    ApprovalMode,
    ModelReasoningEffort,
    SandboxMode,
    WebSearchMode,
} from "@openai/codex-sdk";

type AssertExactUnion<Values extends readonly string[], Union extends string> =
    Exclude<Union, Values[number]> extends never
        ? Exclude<Values[number], Union> extends never
            ? true
            : never
        : never;

export const APPROVAL_POLICY_VALUES = [
    "never",
    "on-request",
    "on-failure",
    "untrusted",
] as const satisfies readonly ApprovalMode[];

export const SANDBOX_MODE_VALUES = [
    "read-only",
    "workspace-write",
    "danger-full-access",
] as const satisfies readonly SandboxMode[];

export const REASONING_EFFORT_VALUES = [
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
] as const satisfies readonly ModelReasoningEffort[];

export const WEB_SEARCH_MODE_VALUES = [
    "disabled",
    "cached",
    "live",
] as const satisfies readonly WebSearchMode[];

const approvalModeSet = new Set<ApprovalMode>(APPROVAL_POLICY_VALUES);
const sandboxModeSet = new Set<SandboxMode>(SANDBOX_MODE_VALUES);
const modelReasoningEffortSet = new Set<ModelReasoningEffort>(
    REASONING_EFFORT_VALUES,
);
const webSearchModeSet = new Set<WebSearchMode>(WEB_SEARCH_MODE_VALUES);

const _assertApprovalModeValues: AssertExactUnion<
    typeof APPROVAL_POLICY_VALUES,
    ApprovalMode
> = true;
const _assertSandboxModeValues: AssertExactUnion<
    typeof SANDBOX_MODE_VALUES,
    SandboxMode
> = true;
const _assertModelReasoningEffortValues: AssertExactUnion<
    typeof REASONING_EFFORT_VALUES,
    ModelReasoningEffort
> = true;
const _assertWebSearchModeValues: AssertExactUnion<
    typeof WEB_SEARCH_MODE_VALUES,
    WebSearchMode
> = true;

export function isApprovalMode(value: string): value is ApprovalMode {
    return approvalModeSet.has(value as ApprovalMode);
}

export function isSandboxMode(value: string): value is SandboxMode {
    return sandboxModeSet.has(value as SandboxMode);
}

export function isModelReasoningEffort(
    value: string,
): value is ModelReasoningEffort {
    return modelReasoningEffortSet.has(value as ModelReasoningEffort);
}

export function isWebSearchMode(value: string): value is WebSearchMode {
    return webSearchModeSet.has(value as WebSearchMode);
}
