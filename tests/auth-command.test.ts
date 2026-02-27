import assert from "node:assert/strict";
import test from "node:test";
import {
    decodeJwtPayload,
    extractDeviceAuthInfo,
    parseAuthStatusFromRaw,
    stripAnsi,
} from "../src/core/discord/auth.js";

function encodeBase64Url(input: string) {
    return Buffer.from(input, "utf8")
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/g, "");
}

function makeJwt(payload: Record<string, unknown>) {
    const header = encodeBase64Url(JSON.stringify({ alg: "none", typ: "JWT" }));
    const body = encodeBase64Url(JSON.stringify(payload));
    return `${header}.${body}.sig`;
}

test("parseAuthStatusFromRaw handles missing access token", () => {
    const status = parseAuthStatusFromRaw(
        JSON.stringify({
            tokens: {},
        }),
    );
    assert.deepEqual(status, {
        state: "not_logged_in",
        reason: "missing_access_token",
    });
});

test("parseAuthStatusFromRaw reports invalid auth json", () => {
    const status = parseAuthStatusFromRaw("{broken");
    assert.deepEqual(status, {
        state: "invalid_auth_file",
        reason: "auth_json_parse_failed",
    });
});

test("parseAuthStatusFromRaw extracts email, plan, and expiration", () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const accessToken = makeJwt({
        exp,
        "https://api.openai.com/profile": {
            email: "alice@example.com",
        },
        "https://api.openai.com/auth": {
            chatgpt_plan_type: "pro",
        },
    });

    const status = parseAuthStatusFromRaw(
        JSON.stringify({
            tokens: {
                access_token: accessToken,
                account_id: "account-123",
            },
        }),
    );

    assert.equal(status.state, "logged_in");
    if (status.state !== "logged_in") return;
    assert.equal(status.email, "alice@example.com");
    assert.equal(status.planType, "pro");
    assert.equal(status.accountId, "account-123");
    assert.equal(status.expiresAtUnix, exp);
    assert.equal(status.expired, false);
    assert.equal(status.expiresAtIso?.startsWith("20"), true);
});

test("parseAuthStatusFromRaw marks expired token", () => {
    const exp = Math.floor(Date.now() / 1000) - 10;
    const accessToken = makeJwt({ exp });
    const status = parseAuthStatusFromRaw(
        JSON.stringify({
            tokens: {
                access_token: accessToken,
            },
        }),
    );

    assert.equal(status.state, "logged_in");
    if (status.state !== "logged_in") return;
    assert.equal(status.expired, true);
});

test("decodeJwtPayload returns null for malformed token", () => {
    assert.equal(decodeJwtPayload("not-a-jwt"), null);
});

test("extractDeviceAuthInfo parses url and code from ANSI output", () => {
    const output = [
        "\u001b[90mWelcome\u001b[0m",
        "1. Open this link in your browser",
        "   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m",
        "2. Enter this one-time code",
        "   \u001b[94m3EN1-CQG4P\u001b[0m",
    ].join("\n");

    const parsed = extractDeviceAuthInfo(output);
    assert.deepEqual(parsed, {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "3EN1-CQG4P",
    });
    assert.equal(stripAnsi(output).includes("\u001b["), false);
});
