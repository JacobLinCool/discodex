# Getting Started

This guide takes you from zero to a working Discodex installation. By the end, you'll have a Discord bot running in your server, a project created, and your first AI-assisted conversation in a thread.

## Prerequisites

Before you begin, make sure you have:

- **Node.js** (v20 or later)
- **pnpm** (v9 or later) — Discodex uses pnpm for dependency management
- **git** — For repository operations and cloning the project
- **A Discord account** with permissions to create applications and manage a server
- **OpenAI Codex access** — You need a valid Codex authentication. In single-user mode, this means a working `auth.json` in your Codex home directory. In multi-user mode, each user authenticates via `/auth login`.

> **Security warning:** Deploy Discodex only to trusted users/roles. Docker can reduce host exposure, but Codex authentication data is still accessible to the bot process and can be exposed by bot-driven runs if policies are too permissive.

## Step 1: Create a Discord Application and Bot

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications).
2. Click **New Application** and give it a name (e.g., "Discodex").
3. Navigate to the **Bot** section in the left sidebar.
4. Click **Reset Token** and save the token securely — you'll need it as `DISCORD_TOKEN`.
5. Under **Privileged Gateway Intents**, enable:
    - **Message Content Intent** — Required for reading messages in threads.
    - **Server Members Intent** — Required for role-based access control.
6. Navigate to the **OAuth2** section.
7. Under **Scopes**, select `bot` and `applications.commands`.
8. Under **Bot Permissions**, select:
    - Manage Roles
    - Manage Channels
    - Send Messages
    - Send Messages in Threads
    - Create Public Threads
    - Read Message History
    - Attach Files
    - Use Slash Commands
    - View Channels
9. Copy the generated URL — you'll use it to invite the bot to your server in a later step.

## Step 2: Clone and Install

```bash
git clone <repository-url>
cd codex-discord-bot
pnpm install
```

## Step 3: Run Database Migrations

Discodex uses SQLite through Prisma for persistent state:

```bash
pnpm run prisma:migrate:deploy
```

This creates the SQLite database file and applies all schema migrations. The default database location is `.data/discodex-state.sqlite`.

> **Note:** `pnpm start` does not run migrations automatically. Always run migrations before starting the bot for the first time, and after pulling updates that include new migrations.

## Step 4: Configure Environment

Create a `.env` file in the project root. At minimum, you need:

```env
DISCORD_TOKEN=your-bot-token-here
```

For most deployments, you'll also want to set the bot workspace:

```env
DISCODEX_BOT_WORKSPACE=.data/workspace
```

### Environment Variable Reference

The table below lists all environment variables. Only `DISCORD_TOKEN` is required — everything else has sensible defaults.

#### Required

| Variable        | Description       | Default             |
| --------------- | ----------------- | ------------------- |
| `DISCORD_TOKEN` | Discord bot token | _(none — required)_ |

#### Core Paths

| Variable                  | Description                                                                     | Default                       |
| ------------------------- | ------------------------------------------------------------------------------- | ----------------------------- |
| `CODEX_BIN`               | Path to the Codex CLI binary                                                    | `codex`                       |
| `DISCODEX_BOT_WORKSPACE`  | Working directory for the bot process                                           | Current working directory     |
| `DISCODEX_WORKSPACE_ROOT` | Root directory for managed project workspaces                                   | `.data/workspaces`            |
| `DISCODEX_STATE_DB_PATH`  | Path to the SQLite database file                                                | `.data/discodex-state.sqlite` |
| `LOG_LEVEL`               | Logging verbosity: `error`, `warn`, `info`, `http`, `verbose`, `debug`, `silly` | `info`                        |
| `LOG_DIR`                 | Directory for log files                                                         | `.data/logs`                  |

#### Discord Channel and Role Names

| Variable                        | Description                                     | Default             |
| ------------------------------- | ----------------------------------------------- | ------------------- |
| `DISCODEX_CATEGORY_NAME`        | Name of the Discord category created by `/init` | `discodex-projects` |
| `DISCODEX_MANAGER_CHANNEL_NAME` | Name of the manager text channel                | `discodex-manager`  |
| `DISCODEX_ADMIN_ROLE_NAME`      | Name of the admin Discord role                  | `discodex-admin`    |
| `DISCODEX_USER_ROLE_NAME`       | Name of the user Discord role                   | `discodex-user`     |

#### Mode Switches

| Variable                         | Description                                                     | Default |
| -------------------------------- | --------------------------------------------------------------- | ------- |
| `DISCODEX_MULTI_USER_ENABLED`    | Enable per-user Codex profiles (and per-user `/auth` behavior)  | `false` |
| `DISCODEX_USE_SYSTEM_CODEX_HOME` | Use the system Codex home directory instead of managed profiles | `false` |

#### Codex Default Settings

These set the default values for new threads. They can be overridden at the project level and the thread level.

| Variable                         | Description                                                                | Default               |
| -------------------------------- | -------------------------------------------------------------------------- | --------------------- |
| `DEFAULT_MODEL`                  | Default Codex model                                                        | _(Codex SDK default)_ |
| `DEFAULT_REASONING_EFFORT`       | Default reasoning effort: `minimal`, `low`, `medium`, `high`, `xhigh`      | _(Codex SDK default)_ |
| `DEFAULT_APPROVAL_POLICY`        | Default approval policy: `never`, `on-request`, `on-failure`, `untrusted`  | _(Codex SDK default)_ |
| `DEFAULT_SANDBOX_MODE`           | Default sandbox mode: `read-only`, `workspace-write`, `danger-full-access` | _(Codex SDK default)_ |
| `DEFAULT_WEB_SEARCH_MODE`        | Default web search mode: `disabled`, `cached`, `live`                      | _(Codex SDK default)_ |
| `DEFAULT_NETWORK_ACCESS_ENABLED` | Whether network access is enabled by default                               | `false`               |

#### Multi-User Profile Configuration

| Variable                     | Description                                                            | Default                                          |
| ---------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| `DISCODEX_CODEX_HOME_ROOT`   | Root directory for per-user Codex profile homes                        | `.data/codex-home`                               |
| `DISCODEX_CODEX_HOME_SHARED` | JSON array of file/directory names shared across profiles via symlinks | _(see [Authentication](./08-authentication.md))_ |

#### Advanced Tuning

| Variable                                  | Description                                                                        | Default            |
| ----------------------------------------- | ---------------------------------------------------------------------------------- | ------------------ |
| `CODEX_ENV_PASSTHROUGH`                   | Comma-separated list of additional environment variable names to pass to Codex CLI | _(none)_           |
| `REPLY_CHUNK_SIZE`                        | Maximum characters per Discord message chunk                                       | `1800`             |
| `PROCESSING_STALE_MS`                     | Milliseconds before a processing job is considered stale and recoverable           | `1800000` (30 min) |
| `DISCORD_PROGRESS_UPDATES_ENABLED`        | Show live progress messages during Codex runs                                      | `true`             |
| `DISCORD_PROGRESS_UPDATE_INTERVAL_MS`     | Minimum milliseconds between progress message updates                              | `2500`             |
| `DISCORD_PROGRESS_MAX_RECENT_EVENTS`      | Maximum number of recent events shown in progress messages                         | `8`                |
| `DISCORD_REPLY_SEND_INTERVAL_MS`          | Delay in milliseconds between sending chunked response messages                    | `300`              |
| `MANAGER_ACTION_EXPIRES_MS`               | Milliseconds before a pending manager action confirmation expires                  | `600000` (10 min)  |
| `DISCORD_UNAUTHORIZED_NOTICE_DELETE_MS`   | Milliseconds before auto-deleting unauthorized access notices                      | `12000`            |
| `DISCORD_UNAUTHORIZED_NOTICE_COOLDOWN_MS` | Cooldown in milliseconds between unauthorized access notices per user              | `30000`            |

## Step 5: Invite the Bot

Use the OAuth2 URL you generated in Step 1 to invite the bot to your Discord server. Make sure you select the correct server from the dropdown.

## Step 6: Initialize Discodex

In any channel in your server, run:

```
/init
```

This creates:

- A **category** named `discodex-projects` (or your custom `DISCODEX_CATEGORY_NAME`)
- A **manager channel** named `discodex-manager` inside that category
- Two **Discord roles**: `discodex-admin` and `discodex-user`

You need Discord's **Manage Server** or **Administrator** permission to run `/init`.

If you run `/init` again later, it will verify the existing installation and recreate any missing roles, but won't duplicate the category or channel.

## Step 7: Assign Roles

After initialization, assign the Discord roles to your team members:

- **discodex-admin** — Full access to all bot features. Assign to team leads and administrators.
- **discodex-user** — Access governed by user policy. Assign to team members who should interact with the bot.

By default, users with the `discodex-user` role can:

- Chat in threads (`thread_chat`: on)
- View thread settings (`thread_settings_view`: on)
- Manage their own auth (`auth_manage_self`: on)

All other capabilities (modifying settings, pausing threads, using the manager channel) are off by default for users. See [Access Control](./07-access-control.md) for details.

## Step 8: Create Your First Project

Go to the `discodex-manager` channel and type a natural language request:

```
create a project named my-app with a new git repository
```

Or, to start from an existing repository:

```
create a project named my-app by cloning https://github.com/org/repo.git
```

The bot will propose the action and show **Confirm** / **Cancel** buttons. Click **Confirm** to execute.

This creates:

- A forum channel named `my-app` inside the `discodex-projects` category
- A git repository (or clone) on the server's filesystem

## Step 9: Start Your First Conversation

1. Go to the newly created `my-app` forum channel.
2. Create a new post (thread) — give it a title like "Explore the codebase."
3. Type a message in the thread, for example:

```
What files are in this repository and what does the project do?
```

The bot will:

1. Show a progress indicator with live updates
2. Run Codex against the project's repository
3. Reply with the AI's response
4. Attach a detailed log file

You now have a working Discodex installation.

## Troubleshooting

### Bot doesn't respond to messages

- Verify the bot is online in the server member list.
- Check that **Message Content Intent** is enabled in the Discord Developer Portal.
- Ensure the user has the `discodex-user` or `discodex-admin` role.
- Confirm the thread is inside a forum channel within the Discodex category.

### `/init` fails with permission error

You need Discord's **Manage Server** or **Administrator** permission to run `/init`.

### Slash commands don't appear

After inviting the bot, slash commands may take up to an hour to propagate globally. If they don't appear, try:

- Removing and re-inviting the bot
- Checking that the `applications.commands` scope was included in the OAuth2 URL

### Database migration errors

If upgrading from an older version:

1. Reset the SQLite database file
2. Run `pnpm run prisma:migrate:deploy`

Or, if you need to preserve data, baseline manually with Prisma migrate resolve before deploying.

### Codex authentication issues

In managed single-user mode (`DISCODEX_MULTI_USER_ENABLED=false`, `DISCODEX_USE_SYSTEM_CODEX_HOME=false`), you can run `/auth login` to authenticate the shared `default` profile.  
In system-home single-user mode (`DISCODEX_MULTI_USER_ENABLED=false`, `DISCODEX_USE_SYSTEM_CODEX_HOME=true`), run `codex login` on the server instead (the `/auth` commands are disabled).  
In multi-user mode, each user must run `/auth login` for their own profile — see [Authentication](./08-authentication.md).

## Next Steps

- [Core Concepts](./03-core-concepts.md) — Understand how Discord structures map to development workflows.
- [Project Management](./04-project-management.md) — Learn the full set of manager channel operations.
- [Access Control](./07-access-control.md) — Configure roles and capabilities for your team.
