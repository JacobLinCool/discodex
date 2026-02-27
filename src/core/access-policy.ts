export type GroupKind = "admin" | "user";

export const CAPABILITY_VALUES = [
    "thread_chat",
    "thread_settings_view",
    "thread_settings_set",
    "thread_pause_resume",
    "thread_reset_context",
    "manager_use",
    "manager_mutate",
    "manager_debug_toggle",
    "auth_manage_self",
] as const;

export type CapabilityKey = (typeof CAPABILITY_VALUES)[number];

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

export const DEFAULT_USER_POLICY: UserPolicy = {
    allowThreadChat: true,
    allowThreadSettingsView: true,
    allowThreadSettingsSet: false,
    allowThreadPauseResume: false,
    allowThreadResetContext: false,
    allowManagerUse: false,
    allowManagerMutate: false,
    allowManagerDebugToggle: false,
    allowAuthManageSelf: true,
};

const capabilitySet = new Set<string>(CAPABILITY_VALUES);

export function isCapabilityKey(value: string): value is CapabilityKey {
    return capabilitySet.has(value);
}

export function getPolicyValue(
    policy: UserPolicy,
    capability: CapabilityKey,
): boolean {
    switch (capability) {
        case "thread_chat":
            return policy.allowThreadChat;
        case "thread_settings_view":
            return policy.allowThreadSettingsView;
        case "thread_settings_set":
            return policy.allowThreadSettingsSet;
        case "thread_pause_resume":
            return policy.allowThreadPauseResume;
        case "thread_reset_context":
            return policy.allowThreadResetContext;
        case "manager_use":
            return policy.allowManagerUse;
        case "manager_mutate":
            return policy.allowManagerMutate;
        case "manager_debug_toggle":
            return policy.allowManagerDebugToggle;
        case "auth_manage_self":
            return policy.allowAuthManageSelf;
        default:
            return false;
    }
}
