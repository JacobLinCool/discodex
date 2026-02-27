export interface UserPolicy {
    allowThreadChat: boolean;
    allowThreadSettingsView: boolean;
    allowThreadSettingsSet: boolean;
    allowThreadPauseResume: boolean;
    allowThreadResetContext: boolean;
    allowManagerUse: boolean;
    allowManagerMutate: boolean;
    allowManagerDebugToggle: boolean;
    allowAuthManageSelf: boolean;
}

type CapabilityDefinition = {
    key: string;
    policyField: keyof UserPolicy;
    defaultValue: boolean;
};

export const CAPABILITY_DEFINITIONS = [
    {
        key: "thread_chat",
        policyField: "allowThreadChat",
        defaultValue: true,
    },
    {
        key: "thread_settings_view",
        policyField: "allowThreadSettingsView",
        defaultValue: true,
    },
    {
        key: "thread_settings_set",
        policyField: "allowThreadSettingsSet",
        defaultValue: false,
    },
    {
        key: "thread_pause_resume",
        policyField: "allowThreadPauseResume",
        defaultValue: false,
    },
    {
        key: "thread_reset_context",
        policyField: "allowThreadResetContext",
        defaultValue: false,
    },
    {
        key: "manager_use",
        policyField: "allowManagerUse",
        defaultValue: false,
    },
    {
        key: "manager_mutate",
        policyField: "allowManagerMutate",
        defaultValue: false,
    },
    {
        key: "manager_debug_toggle",
        policyField: "allowManagerDebugToggle",
        defaultValue: false,
    },
    {
        key: "auth_manage_self",
        policyField: "allowAuthManageSelf",
        defaultValue: true,
    },
] as const satisfies readonly CapabilityDefinition[];

export type CapabilityKey = (typeof CAPABILITY_DEFINITIONS)[number]["key"];

export interface AccessDecision {
    allowed: boolean;
    reason: string;
    source:
        | "guild_owner"
        | "discord_admin"
        | "admin_role"
        | "missing_user_role"
        | "user_policy"
        | "unknown_capability";
}

export const CAPABILITY_VALUES = CAPABILITY_DEFINITIONS.map(
    ({ key }) => key,
) as readonly CapabilityKey[];

const capabilityMap = new Map<
    CapabilityKey,
    (typeof CAPABILITY_DEFINITIONS)[number]
>(CAPABILITY_DEFINITIONS.map((definition) => [definition.key, definition]));

function buildDefaultUserPolicy(): UserPolicy {
    const policy = {} as UserPolicy;
    for (const definition of CAPABILITY_DEFINITIONS) {
        policy[definition.policyField] = definition.defaultValue;
    }
    return policy;
}

export const DEFAULT_USER_POLICY = buildDefaultUserPolicy();

const capabilitySet = new Set<string>(CAPABILITY_VALUES);

export function isCapabilityKey(value: string): value is CapabilityKey {
    return capabilitySet.has(value);
}

export function getCapabilityDefinition(capability: CapabilityKey) {
    const definition = capabilityMap.get(capability);
    if (!definition) {
        throw new Error(`Unknown capability key: ${capability}`);
    }
    return definition;
}

export function getPolicyValue(
    policy: UserPolicy,
    capability: CapabilityKey,
): boolean {
    const definition = getCapabilityDefinition(capability);
    return policy[definition.policyField];
}
