export type AuthStatus =
    | {
          state: "not_logged_in";
          reason: "missing_auth_file" | "missing_access_token";
      }
    | {
          state: "invalid_auth_file";
          reason: string;
      }
    | {
          state: "logged_in";
          email: string | null;
          planType: string | null;
          accountId: string | null;
          expiresAtUnix: number | null;
          expiresAtIso: string | null;
          expired: boolean;
      };

function asObject(value: unknown): Record<string, unknown> | null {
    if (typeof value !== "object" || value === null) {
        return null;
    }
    return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumber(value: unknown): number | null {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
    }
    return value;
}

export function stripAnsi(input: string) {
    return input
        .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, "");
}

function decodeBase64Url(raw: string): string | null {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const remainder = normalized.length % 4;
    const padded =
        remainder === 0
            ? normalized
            : `${normalized}${"=".repeat(4 - remainder)}`;
    try {
        return Buffer.from(padded, "base64").toString("utf8");
    } catch {
        return null;
    }
}

export function decodeJwtPayload(
    token: string,
): Record<string, unknown> | null {
    const segments = token.split(".");
    if (segments.length < 2 || !segments[1]) return null;

    const decoded = decodeBase64Url(segments[1]);
    if (!decoded) return null;

    try {
        const parsed = JSON.parse(decoded) as unknown;
        return asObject(parsed);
    } catch {
        return null;
    }
}

function toIsoFromUnixSeconds(seconds: number): string {
    return new Date(seconds * 1000).toISOString();
}

export function parseAuthStatusFromRaw(
    rawAuthJson: string,
    nowMs = Date.now(),
): AuthStatus {
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawAuthJson);
    } catch {
        return {
            state: "invalid_auth_file",
            reason: "auth_json_parse_failed",
        };
    }

    const root = asObject(parsed);
    if (!root) {
        return {
            state: "invalid_auth_file",
            reason: "auth_json_not_object",
        };
    }

    const tokens = asObject(root["tokens"]);
    if (!tokens) {
        return {
            state: "not_logged_in",
            reason: "missing_access_token",
        };
    }

    const accessToken = asNonEmptyString(tokens["access_token"]);
    if (!accessToken) {
        return {
            state: "not_logged_in",
            reason: "missing_access_token",
        };
    }

    const payload = decodeJwtPayload(accessToken);
    if (!payload) {
        return {
            state: "invalid_auth_file",
            reason: "access_token_payload_parse_failed",
        };
    }

    const authClaims = asObject(payload["https://api.openai.com/auth"]);
    const profileClaims = asObject(payload["https://api.openai.com/profile"]);
    const expUnix = asFiniteNumber(payload["exp"]);

    const expiresAtUnix =
        expUnix !== null ? Math.floor(Math.max(0, expUnix)) : null;
    const expiresAtIso =
        expiresAtUnix !== null ? toIsoFromUnixSeconds(expiresAtUnix) : null;
    const expired =
        expiresAtUnix !== null ? expiresAtUnix * 1000 <= nowMs : false;

    return {
        state: "logged_in",
        email: asNonEmptyString(profileClaims?.["email"]),
        planType: asNonEmptyString(authClaims?.["chatgpt_plan_type"]),
        accountId: asNonEmptyString(tokens["account_id"]),
        expiresAtUnix,
        expiresAtIso,
        expired,
    };
}

export function extractDeviceAuthInfo(output: string): {
    verificationUrl: string | null;
    userCode: string | null;
} {
    const sanitized = stripAnsi(output);
    const urlMatch = sanitized.match(
        /https:\/\/auth\.openai\.com\/codex\/device\b/,
    );
    const codeMatch = sanitized.match(/\b[A-Z0-9]{4,8}-[A-Z0-9]{4,8}\b/);

    return {
        verificationUrl: urlMatch?.[0] ?? null,
        userCode: codeMatch?.[0] ?? null,
    };
}
