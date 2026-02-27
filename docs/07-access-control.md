# Access Control

Discodex includes a built-in access control system that determines who can use which features. This document explains the access model, the capability system, and how to configure policies for your team.

## Why Access Control Matters

In a single-user CLI tool, access control is simple: whoever has the API key can do everything. But Discodex runs in a shared Discord server where many people can interact with the bot. Without access control:

- Any server member could create or delete projects, potentially disrupting the team's work.
- Anyone could change thread settings to `danger-full-access`, creating security risks on the server.
- There would be no way to let junior developers chat with the AI while restricting them from administrative operations.
- No audit trail would exist for who did what.

Discodex's access control solves these problems with a simple two-group model that maps to Discord's existing role system.

## Two-Group Model

Discodex has exactly two access groups:

### Admin Group

Admins have **full, unrestricted access** to all bot features. Every capability check is bypassed for admins. Admin status is determined automatically — you don't configure individual admin permissions.

### User Group

Users have access governed by a **guild-wide capability policy**. The policy is a set of boolean toggles that control which features users can access. All users share the same policy — there are no per-user permission overrides.

This two-group model is deliberately simple. Discodex does not implement a full role-based access control system with custom roles, per-channel overrides, or feature sets. The rationale is that most teams need only two levels: trusted administrators who can do everything, and regular users whose access is governed by a uniform policy.

## Admin Determination

A member is considered an admin if **any** of the following are true:

1. **Guild owner** — The owner of the Discord server is always an admin.
2. **Discord Administrator permission** — Any member with Discord's `Administrator` permission flag.
3. **Discord Manage Guild permission** — Any member with Discord's `ManageGuild` (Manage Server) permission flag.
4. **Discodex admin role** — Any member with the `discodex-admin` Discord role (created by `/init`).

These rules are evaluated in order. If any rule matches, the member is an admin and all capability checks are bypassed.

**Important:** Discodex admin status is separate from Discord channel permissions. Being a Discodex admin doesn't grant Discord-level permissions (like managing channels or roles), and having Discord admin permissions doesn't automatically make you aware of Discodex — you still need to interact with the bot's commands and channels.

## User Capability Reference

The user group policy consists of 9 capabilities. Each can be toggled on or off independently. The table below lists every capability, what it controls, and its default value after `/init`.

| Capability             | Controls                                                                                        | Default |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `thread_chat`          | Sending messages in project threads that trigger Codex runs                                     | **on**  |
| `thread_settings_view` | Using `/thread settings view` to see current thread settings                                    | **on**  |
| `thread_settings_set`  | Using `/thread settings set` to modify thread settings                                          | off     |
| `thread_pause_resume`  | Using `/thread pause` and `/thread resume`                                                      | off     |
| `thread_reset_context` | Using `/thread reset_context` to clear AI conversation history                                  | off     |
| `manager_use`          | Sending messages in the manager channel (read-only operations like listing projects)            | off     |
| `manager_mutate`       | Confirming or canceling mutating manager actions (create, archive, rename, worktree operations) | off     |
| `manager_debug_toggle` | Using `/manager debug mode:on\|off` to toggle debug output                                      | off     |
| `auth_manage_self`     | Using `/auth login`, `/auth logout`, and `/auth status` commands                                | **on**  |

### Default Policy Rationale

The default policy after `/init` enables three capabilities:

- **`thread_chat`** — Users need to be able to talk to the AI. This is the core function.
- **`thread_settings_view`** — Viewing settings is non-destructive and helps users understand the thread's configuration.
- **`auth_manage_self`** — In multi-user mode, users need to manage their own authentication.

Everything else is off by default, following the principle of least privilege. Admins must explicitly grant additional capabilities to the user group.

## Managing Roles

### Viewing Current Configuration

```
/access status
```

This displays:

- The Discord roles mapped to the admin and user groups
- The current user capability policy

### Mapping Discord Roles

The admin and user groups are each mapped to a Discord role. By default, these are the roles created by `/init` (`discodex-admin` and `discodex-user`). You can remap them to existing Discord roles:

```
/access role set group:admin role:@Team-Lead
/access role set group:user role:@Developer
```

After remapping, members with the `@Team-Lead` role will be treated as Discodex admins, and members with the `@Developer` role will be treated as Discodex users (subject to the capability policy).

**Note:** Remapping roles does not remove the original roles from Discord. It only changes which role Discodex checks for access decisions.

## Managing User Policy

### Viewing the Policy

```
/access policy view
```

Displays every capability and its current on/off status.

### Setting Individual Capabilities

```
/access policy set capability:thread_settings_set mode:on
```

This enables the `thread_settings_set` capability for all users with the user role. Changes take effect immediately.

```
/access policy set capability:manager_use mode:off
```

This disables the `manager_use` capability for all users.

### Resetting to Defaults

```
/access policy reset
```

Resets the user policy to the default values (see table above). This is useful if you've experimented with settings and want to return to a known-good baseline.

## Unauthorized Access Behavior

When a user without the required capability attempts an action, Discodex:

1. Denies the action.
2. Sends a short notice message explaining which capability is missing.
3. Auto-deletes the notice after a configurable timeout (default: 12 seconds, controlled by `DISCORD_UNAUTHORIZED_NOTICE_DELETE_MS`).
4. Rate-limits notices per user (default: 30-second cooldown, controlled by `DISCORD_UNAUTHORIZED_NOTICE_COOLDOWN_MS`).

The auto-delete and rate-limiting prevent unauthorized access notices from cluttering the channel.

For thread messages specifically: if a user lacks `thread_chat`, the bot does not enqueue a Codex run and sends the short notice instead. The user's message remains in the thread (Discodex doesn't delete user messages).

## Audit Logging

Access decisions are recorded in the database. Each record includes:

- The actor (Discord user ID)
- The capability being checked
- The decision (allowed or denied)
- The source of the decision (guild owner, Discord admin, admin role, user policy, missing user role)
- The context (which feature was being accessed)

This audit trail helps administrators understand access patterns and investigate incidents.

## Recommended Policy Configurations

### Conservative (Default)

The out-of-the-box configuration. Users can chat and view settings. Everything else requires admin access.

```
thread_chat:           on
thread_settings_view:  on
thread_settings_set:   off
thread_pause_resume:   off
thread_reset_context:  off
manager_use:           off
manager_mutate:        off
manager_debug_toggle:  off
auth_manage_self:      on
```

**Best for:** Teams where only a few trusted administrators should control project setup and configuration. Most team members just use the AI for coding.

### Team-Trusted

Users can manage their own threads (settings, pause, reset) and view projects in the manager channel, but cannot create or modify projects.

```
thread_chat:           on
thread_settings_view:  on
thread_settings_set:   on
thread_pause_resume:   on
thread_reset_context:  on
manager_use:           on
manager_mutate:        off
manager_debug_toggle:  off
auth_manage_self:      on
```

**Best for:** Experienced teams where developers are trusted to manage their own thread settings and need to see project listings, but project creation and deletion is still restricted to admins.

### Delegated

Users have full thread control and can use the manager channel, including creating and managing projects.

```
thread_chat:           on
thread_settings_view:  on
thread_settings_set:   on
thread_pause_resume:   on
thread_reset_context:  on
manager_use:           on
manager_mutate:        on
manager_debug_toggle:  off
auth_manage_self:      on
```

**Best for:** Small, high-trust teams where everyone is effectively an administrator. The confirmation workflow for mutating manager actions still provides a safety net.

## Access Control and Discord Permissions

Discodex's access control is a separate layer from Discord's permission system. The two are independent:

- **Discord permissions** control who can see channels, send messages, manage the server, etc. These are configured through Discord's role and channel permission settings.
- **Discodex capabilities** control which bot features respond to a user's interactions. These are configured through `/access` commands.

Discodex does not modify Discord channel or category permission overwrites. If a user can see the manager channel (per Discord permissions) but doesn't have the `manager_use` capability, they can type messages but the bot will respond with an unauthorized notice.

For a clean setup, consider aligning Discord channel visibility with Discodex capabilities. For example, if only admins should use the manager channel, restrict Discord-level visibility to the admin role.

## Next Steps

- [Authentication](./08-authentication.md) — Configure multi-user mode and per-user Codex login.
- [Thread Configuration](./06-thread-configuration.md) — Reference for the thread settings that capabilities control access to.
- [Getting Started](./02-getting-started.md) — Initial setup, including role assignment.
