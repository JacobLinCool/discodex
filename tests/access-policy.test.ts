import assert from "node:assert/strict";
import test from "node:test";
import {
    CAPABILITY_DEFINITIONS,
    CAPABILITY_VALUES,
    DEFAULT_USER_POLICY,
    getCapabilityDefinition,
    getPolicyValue,
    type UserPolicy,
} from "../src/core/access-policy.js";

test("capability values follow definition order", () => {
    assert.deepEqual(
        CAPABILITY_VALUES,
        CAPABILITY_DEFINITIONS.map((definition) => definition.key),
    );
});

test("capability definitions round-trip through user policy fields", () => {
    const policy = { ...DEFAULT_USER_POLICY } as UserPolicy;

    for (const definition of CAPABILITY_DEFINITIONS) {
        const capability = definition.key;
        const capabilityDefinition = getCapabilityDefinition(capability);

        assert.equal(capabilityDefinition.policyField, definition.policyField);
        assert.equal(
            getPolicyValue(policy, capability),
            policy[definition.policyField],
        );

        policy[definition.policyField] = !policy[definition.policyField];
        assert.equal(
            getPolicyValue(policy, capability),
            policy[definition.policyField],
        );
    }
});
