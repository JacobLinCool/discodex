import assert from "node:assert/strict";
import test from "node:test";
import { parseBooleanEnvValue } from "../src/core/config.js";

test("parseBooleanEnvValue supports canonical true/false strings", () => {
    assert.equal(parseBooleanEnvValue("true", "X"), true);
    assert.equal(parseBooleanEnvValue("false", "X"), false);
    assert.equal(parseBooleanEnvValue("1", "X"), true);
    assert.equal(parseBooleanEnvValue("0", "X"), false);
    assert.equal(parseBooleanEnvValue("yes", "X"), true);
    assert.equal(parseBooleanEnvValue("no", "X"), false);
    assert.equal(parseBooleanEnvValue("on", "X"), true);
    assert.equal(parseBooleanEnvValue("off", "X"), false);
});

test("parseBooleanEnvValue trims and normalizes case", () => {
    assert.equal(parseBooleanEnvValue(" False ", "X"), false);
    assert.equal(parseBooleanEnvValue(" TRUE ", "X"), true);
});

test("parseBooleanEnvValue returns undefined for empty values", () => {
    assert.equal(parseBooleanEnvValue(undefined, "X"), undefined);
    assert.equal(parseBooleanEnvValue("   ", "X"), undefined);
});

test("parseBooleanEnvValue rejects invalid boolean values", () => {
    assert.throws(() => parseBooleanEnvValue("abc", "DISCODEX_FLAG"));
});
