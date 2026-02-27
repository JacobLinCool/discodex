# Authentication

Discodex supports two authentication modes: single-user mode (default) and multi-user mode. This document explains both modes, how per-user authentication works, the profile directory structure, and the `/auth` commands.

## Why Multi-User Authentication?

In single-user mode, every Codex request goes through a single set of credentials. This is simple but has drawbacks in a team setting:

**Billing concentration.** All API usage is billed to one account. There's no way to track or attribute costs per team member.

**Rate limit sharing.** All users share the same rate limits. If one developer runs a large batch of prompts, it can slow down everyone else.

**No individual accountability.** The Codex API sees one user. If a team member runs a problematic prompt, there's no API-level audit trail linking it to a specific person.

**Token management.** If the single credential expires or is revoked, the entire team loses access until it's renewed.

Multi-user mode solves these problems by giving each Discord user their own Codex profile with their own authentication token. Each user's API calls are billed to their own account, subject to their own rate limits, and individually traceable.

## Single-User Mode (Default)

Single-user mode is the default (`DISCODEX_MULTI_USER_ENABLED=false`). In this mode, all Codex requests use the `default` profile.

### How Single-User Authentication Works

The `default` profile's `auth.json` is a symlink to the base Codex home's `auth.json`.

**If `DISCODEX_USE_SYSTEM_CODEX_HOME=false` (default):**

- The base Codex home is `<DISCODEX_CODEX_HOME_ROOT>/base/` (default: `.data/codex-home/base/`).
- You can authenticate the shared `default` profile with `/auth login` directly in Discord.
- Or you can place a valid `auth.json` file at `.data/codex-home/base/auth.json` (for example by running `codex login` on the server and copying from `~/.codex/auth.json`).

**If `DISCODEX_USE_SYSTEM_CODEX_HOME=true`:**

- The base Codex home is the system Codex home directory (`$CODEX_HOME` or `~/.codex`).
- Discodex does not pass `CODEX_HOME` to the SDK, so Codex uses its default home.
- `/auth` commands are disabled in this mode.
- You need to ensure the system's Codex home has a valid `auth.json`.
- This is the simplest setup: just run `codex login` on the server and you're done.

### System Codex Home Matrix

| `DISCODEX_USE_SYSTEM_CODEX_HOME` | `DISCODEX_MULTI_USER_ENABLED` | Behavior                                                                                                                   |
| -------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `false`                          | `false`                       | Managed profile home at `<CODEX_HOME_ROOT>/default`. Shared entries symlink to `<CODEX_HOME_ROOT>/base`. **Default mode.** |
| `true`                           | `false`                       | No `CODEX_HOME` passed to SDK — Codex uses system default (`~/.codex`). Simplest setup.                                    |
| `false`                          | `true`                        | Per-user profile homes. Shared entries symlink to `<CODEX_HOME_ROOT>/base`.                                                |
| `true`                           | `true`                        | Per-user profile homes. Shared entries symlink to system Codex home (`$CODEX_HOME` or `~/.codex`).                         |

## Multi-User Mode

To enable multi-user mode, set:

```env
DISCODEX_MULTI_USER_ENABLED=true
```

In multi-user mode:

- Each Discord user gets their own Codex profile, identified by their Discord user ID.
- The `/auth` commands are enabled.
- Each user must authenticate individually before using Codex features.
- API calls are billed to each user's own account.

## Profile Directory Structure

Discodex manages Codex profile directories under `DISCODEX_CODEX_HOME_ROOT` (default: `.data/codex-home`):

```
<DISCODEX_CODEX_HOME_ROOT>/
  ├── base/                   ← Shared base (or symlinks to system Codex home)
  │     ├── auth.json         ← Default profile's auth (single-user mode)
  │     ├── config.json       ← Shared configuration
  │     ├── instructions.md   ← Shared instructions
  │     ├── AGENTS.md         ← Shared agents file
  │     ├── sessions/         ← Shared sessions
  │     └── ...               ← Other shared entries
  ├── default/                ← Default profile home
  │     ├── auth.json → ../base/auth.json  (symlink)
  │     ├── config.json → ../base/config.json  (symlink)
  │     └── ...               ← Other shared entries (symlinks)
  └── user/
        ├── 123456789/        ← User profile (Discord user ID)
        │     ├── auth.json   ← User's own auth (local file, NOT symlink)
        │     ├── config.json → ../../base/config.json  (symlink)
        │     └── ...         ← Other shared entries (symlinks)
        └── 987654321/        ← Another user's profile
              ├── auth.json
              └── ...
```

### How Profile Homes Work

When Discodex prepares a Codex environment for a run:

1. It determines the profile ID:
    - In single-user mode: always `default`.
    - In multi-user mode: the Discord user ID of the message author.

2. It resolves the profile directory path:
    - `default` → `<CODEX_HOME_ROOT>/default/`
    - User `123456789` → `<CODEX_HOME_ROOT>/user/123456789/`

3. It creates the directory if it doesn't exist.

4. It reconciles shared entries — every path listed in `DISCODEX_CODEX_HOME_SHARED` is symlinked from the profile directory to the base directory.

5. It handles the `auth.json` file:
    - For the `default` profile: symlinks to `base/auth.json`.
    - For user profiles: verifies it's a local file (not a symlink).

6. If authentication is required (which it is by default): validates the auth file exists and is readable.

7. Sets `CODEX_HOME` to the profile directory path when invoking the Codex SDK.

## Shared vs Local Files

The profile system distinguishes between **shared files** and **local files**:

### Shared Files

Files and directories listed in `DISCODEX_CODEX_HOME_SHARED` are shared across all profiles via symlinks. This means every profile uses the same underlying file for these entries. Changes made through one profile are visible to all profiles.

The default shared entries include:

| Entry                      | Type      | Purpose                       |
| -------------------------- | --------- | ----------------------------- |
| `config.json`              | File      | Codex configuration           |
| `config.toml`              | File      | Codex TOML configuration      |
| `instructions.md`          | File      | Custom instructions for Codex |
| `AGENTS.md`                | File      | Agent definitions             |
| `history.jsonl`            | File      | Command history               |
| `models_cache.json`        | File      | Cached model list             |
| `log/`                     | Directory | Log files                     |
| `rules/`                   | Directory | Rule definitions              |
| `sessions/`                | Directory | Session data                  |
| `skills/`                  | Directory | Skill definitions             |
| `sqlite/`                  | Directory | Internal SQLite databases     |
| `tmp/`                     | Directory | Temporary files               |
| `worktrees/`               | Directory | Worktree metadata             |
| `vendor_imports/`          | Directory | Vendor imports                |
| `shell_snapshots/`         | Directory | Shell snapshots               |
| `.codex-global-state.json` | File      | Global state                  |
| `.personality_migration`   | File      | Personality migration flag    |
| `update-check.json`        | File      | Update check state            |
| `version.json`             | File      | Version information           |

You can customize the shared entries by setting `DISCODEX_CODEX_HOME_SHARED` to a JSON array:

```env
DISCODEX_CODEX_HOME_SHARED='["config.json","instructions.md","AGENTS.md"]'
```

### Local Files

The `auth.json` file is always **local** to each user profile in multi-user mode. This is enforced by design:

- User profile `auth.json` must be a regular file, not a symlink.
- If Discodex detects a symlink at a user's `auth.json`, it rejects it as invalid.
- Each user's credentials are isolated — one user cannot access another user's authentication token.

This isolation is a security requirement: Codex authentication tokens are sensitive and must not be shared between users.

## `/auth` Commands

The `/auth` commands are available when either:

- `DISCODEX_MULTI_USER_ENABLED=true`, or
- `DISCODEX_USE_SYSTEM_CODEX_HOME=false` (managed single-user mode).

`/auth` commands are disabled only when `DISCODEX_MULTI_USER_ENABLED=false` **and** `DISCODEX_USE_SYSTEM_CODEX_HOME=true`.

Profile target:

- Multi-user mode: `/auth` applies to your user profile (`user/<discord-user-id>/auth.json`).
- Managed single-user mode: `/auth` applies to the shared `default` profile (`default/auth.json`), so changing login affects everyone in the guild.

All `/auth` commands:

- Are guild-only (cannot be used in DMs).
- Reply as ephemeral messages (only visible to the user who ran the command).
- Require the `auth_manage_self` capability (enabled by default for users).

### `/auth login`

Starts the Codex device authorization flow.

```
/auth login
```

**What happens:**

1. Discodex runs `codex login --device-auth` for your profile.
2. The bot replies with a verification URL and a user code.
3. You open the URL in your browser and enter the code.
4. After you authorize, the bot updates the reply to confirm success and show your auth status.

**Options:**

- `force:true` — Start the login flow even if you're already logged in. Use this to re-authorize (e.g., after token expiration).

```
/auth login force:true
```

**Without `force`:** If you're already logged in with a valid (non-expired) token, the bot will tell you and skip the login flow.

**Timeout:** The device authorization flow times out after 16 minutes. If you don't complete verification in time, run `/auth login` again.

**Concurrent login protection:** Only one login flow can run per profile at a time. If you try to start a second login while one is in progress, the bot will ask you to wait.

### `/auth logout`

Logs out of your Codex profile.

```
/auth logout
```

This runs `codex logout` for your profile, which removes or invalidates the authentication token. After logout, you'll need to run `/auth login` again to use Codex features.

**Concurrent login protection:** If a login flow is currently running for your profile, `/auth logout` is blocked. Wait for the login to complete (or time out) first.

### `/auth status`

Shows your current authentication status.

```
/auth status
```

Displays:

- **Profile ID** — Your Discord user ID (or `default` in single-user mode).
- **Auth file path** — The filesystem path to your `auth.json`.
- **Login status** — `logged_in`, `logged_in (token expired)`, `not_logged_in`, or `auth_file_invalid`.
- **Email** — The email associated with your Codex account (if logged in).
- **Plan** — Your Codex plan type (if logged in).
- **Account ID** — Your Codex account ID (if logged in).
- **Token expiry** — When your access token expires (if logged in).

If your token is expired, the status message will include a recommendation to run `/auth login force:true`.

## Team Onboarding Workflow

Here's a typical workflow for onboarding a team to multi-user Discodex:

### 1. Administrator Setup

```env
# .env
DISCORD_TOKEN=...
DISCODEX_MULTI_USER_ENABLED=true
```

Start the bot, run `/init`, and assign the `discodex-user` role to team members.

### 2. User Self-Service Login

Each team member runs:

```
/auth login
```

They receive an ephemeral message with a verification URL and code. They open the URL, enter the code, and authorize with their Codex account. The bot confirms the login.

### 3. Verify Status

Each user can verify their authentication:

```
/auth status
```

### 4. Start Working

Once authenticated, users can interact with project threads normally. Their Codex runs use their own authentication token.

### 5. Ongoing Maintenance

If a user's token expires (tokens have a limited lifetime), they run:

```
/auth login force:true
```

The team lead can check who needs to re-authenticate by asking users to run `/auth status`.

## Handling Expired Tokens

Codex access tokens have an expiration time. When a token expires:

1. The user's next Codex run will fail with an authentication error.
2. `/auth status` will show `logged_in (token expired)` with a recommendation to re-login.
3. The user runs `/auth login force:true` to get a new token.

There is no automatic token refresh — Discodex intentionally requires explicit re-authentication. This ensures users are aware of and consent to ongoing API access.

## Security Notes

### Token Storage

Authentication tokens are stored as `auth.json` files on the server's filesystem. These files contain sensitive credentials:

- Store the bot's data directory (`.data/`) with appropriate filesystem permissions.
- Do not expose the `.data/` directory through web servers or shared drives.
- Consider encrypting the disk if running in a cloud environment.

### Trusted-User Requirement

Discodex is not a credential-isolation boundary. Even when running in Docker, Codex credentials are still readable by the bot process, and bot-driven runs can potentially expose sensitive files depending on your policies and runtime settings.

Only deploy Discodex to trusted teams and trusted Discord roles.

### Profile Isolation

In multi-user mode, each user's `auth.json` is a separate local file. Discodex enforces this by rejecting symlinks for user auth files. However, the bot process itself can read all auth files — security isolation is at the file level, not at the process level.

### Admin Access

Administrators managing the server have filesystem access to all user profiles. This is inherent to the architecture — the bot process needs to read auth files to make API calls on behalf of users.

### Ephemeral Replies

All `/auth` command responses are ephemeral (visible only to the user who ran the command). This prevents leaking authentication details like email, account ID, or token expiry to other server members.

### Login Flow Security

The device authorization flow runs through OpenAI's authentication system. The verification URL and user code are displayed only to the requesting user (via ephemeral message). The code is one-time-use and expires independently.

## Next Steps

- [Access Control](./07-access-control.md) — Configure the `auth_manage_self` capability and other access policies.
- [Getting Started](./02-getting-started.md) — Initial setup, including environment configuration for multi-user mode.
- [Core Concepts](./03-core-concepts.md) — Understand how profiles fit into the broader Discodex architecture.
