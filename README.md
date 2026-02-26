# discordex

Discordex Discord bot for guild servers with project channels and stateful threads.

## Core model

- One guild installation (`/init`) creates:
  - a category (default: `discordex-projects`)
  - a manager text channel (default: `discordex-manager`)
- Each project is a forum channel under that category.
- Each forum post/thread is a persistent Discordex conversation.
- Thread runtime parameters are stored in SQLite per Discord thread.

## Slash commands

- `/init`
- `/thread settings view`
- `/thread settings set`
- `/thread pause`
- `/thread resume`
- `/thread reset_context`
- `/manager debug mode:on|off`
- `/access status`
- `/access role set group:<admin|user> role:<@role>`
- `/access policy view`
- `/access policy set capability:<...> mode:<on|off>`
- `/access policy reset`

## Access model

- Exactly two bot groups: `admin` and `user`.
- No per-user custom permission and no feature-set system.
- Bot permission does not modify Discord channel/category permission overwrite.
- Admin is determined by:
  - guild owner
  - Discord `Administrator` / `ManageGuild`
  - mapped `discordex-admin` role
- User capabilities are guild-wide policy toggles for the mapped `discordex-user` role.
- Default user policy after `/init`:
  - `thread_chat = on`
  - `thread_settings_view = on`
  - all others `off`
- If user lacks bot permission for `thread_chat`, bot does not enqueue Discordex run and sends a short warning message that auto-deletes.

## Manager channel behavior

In manager channel, admins can use natural language requests such as:

- `create a project named api with workspace /absolute/path/to/repo`
- `list projects`
- `archive project api`

Manager responses are generated via Discordex structured output schema.
Mutating actions are proposed first, then executed only after confirm button click.

## Environment variables

See `.env.example`.

Required:

- `DISCORD_TOKEN`

Common runtime:

- `CODEX_BIN`
- `CODEX_ENV_PASSTHROUGH` (optional comma-separated whitelist additions)
- `BOT_WORKSPACES`
- `STATE_DB_PATH`
- `LOG_LEVEL`
- `LOG_DIR`
- `DISCORD_PROGRESS_UPDATES_ENABLED`
- `DISCORD_PROGRESS_UPDATE_INTERVAL_MS`
- `DISCORD_PROGRESS_MAX_RECENT_EVENTS`
- `DISCORD_REPLY_SEND_INTERVAL_MS`
- `DISCORDEX_CATEGORY_NAME`
- `DISCORDEX_MANAGER_CHANNEL_NAME`
- `DISCORDEX_ADMIN_ROLE_NAME`
- `DISCORDEX_USER_ROLE_NAME`
- `MANAGER_ACTION_EXPIRES_MS`
- `DISCORD_UNAUTHORIZED_NOTICE_DELETE_MS`
- `DISCORD_UNAUTHORIZED_NOTICE_COOLDOWN_MS`

Optional default Discordex runtime values:

- `DEFAULT_MODEL`
- `DEFAULT_REASONING_EFFORT`
- `DEFAULT_APPROVAL_POLICY`
- `DEFAULT_SANDBOX_MODE`
- `DEFAULT_WEB_SEARCH_MODE`
- `DEFAULT_NETWORK_ACCESS_ENABLED`

## Development

```bash
pnpm install
pnpm run prisma:migrate:deploy
pnpm run validate
pnpm start
```

## Prisma

Database access is managed through Prisma Client.

```bash
pnpm run prisma:migrate:deploy
pnpm run prisma:generate
pnpm run prisma:format
pnpm run prisma:studio
```

This project uses Prisma 7 driver adapters:

- Schema datasource URL is configured in `prisma.config.ts`
- Runtime client uses `@prisma/adapter-better-sqlite3`
- SQLite file path defaults to `STATE_DB_PATH` from `.env` (or can be overridden by `DATABASE_URL`)

Codex CLI env is whitelist-based. The bot passes a safe env map via `CodexOptions.env` and does not allow SDK default full `process.env` inheritance.

## Diagnostics

```bash
pnpm run db:inspect
```

## Notes

- Workspace paths for project creation must be absolute existing directories.
- Project threads show Discordex intermediate progress in a single throttled status message to avoid Discord rate-limit pressure.
