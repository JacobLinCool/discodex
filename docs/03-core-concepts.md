# Core Concepts

This document explains the mental model behind Discodex — how Discord structures map to development workflows, how data flows through the system, and how the different layers of configuration interact.

Understanding these concepts will help you reason about Discodex's behavior and make informed decisions about how to configure it for your team.

## Guild Installation Model

Discodex operates at the Discord server (guild) level. When you run `/init`, Discodex installs itself into your guild by creating:

1. **A category** (default name: `discodex-projects`) — A container for all Discodex channels.
2. **A manager channel** (default name: `discodex-manager`) — The control plane where admins manage projects.
3. **Two Discord roles** (default names: `discodex-admin` and `discodex-user`) — For access control.

This installation is recorded in the database and persists across bot restarts. Running `/init` again reuses the existing installation — it will recreate missing roles but won't duplicate channels.

Each guild has exactly one Discodex installation. You can customize the names of the category, manager channel, and roles via environment variables (`DISCODEX_CATEGORY_NAME`, `DISCODEX_MANAGER_CHANNEL_NAME`, `DISCODEX_ADMIN_ROLE_NAME`, `DISCODEX_USER_ROLE_NAME`), but these must be set before running `/init`.

## Projects: Forum Channels Backed by Git Repositories

A **project** is the fundamental unit of organization in Discodex. Each project has two sides:

**On Discord:** A project is a forum channel inside the Discodex category. Forum channels allow creating posts (threads) with titles, which maps naturally to AI conversation sessions.

**On the filesystem:** A project is a managed workspace containing a git repository. When you create a project, Discodex either initializes a new git repository or clones an existing one into a structured directory layout.

### Why Forum Channels?

Discodex uses Discord forum channels (not regular text channels) because they provide:

- **Named threads** — Each post has a title, making it easy to organize sessions by topic ("Fix auth bug", "Add rate limiting", "Research caching strategies").
- **Thread isolation** — Each thread is its own independent conversation. Messages in one thread don't appear in another.
- **Built-in archival** — Discord automatically archives inactive threads, and users can browse archived threads for history.

### Workspace Directory Structure

Each project's files live on the server under `DISCODEX_WORKSPACE_ROOT` (default: `.data/workspaces`):

```
<DISCODEX_WORKSPACE_ROOT>/
  └── <workspace-id>/
        ├── repository/     ← The main git repository
        └── worktree/       ← Directory for managed worktrees
              ├── feature-x/
              └── bugfix-y/
```

The `workspace-id` is derived from the project name (lowercased, sanitized to `[a-z0-9._-]`). If a name collision occurs, a numeric suffix is appended (e.g., `my-app-2`).

The `repository/` directory is the primary working tree — this is where Codex reads and writes code by default. The `worktree/` directory holds additional git worktrees that allow parallel work on different branches.

### Project Lifecycle

Projects have two statuses:

- **active** — Normal operation. Threads can be created and messages are processed.
- **archived** — The project is frozen. Existing threads stop processing new messages. The forum channel and workspace remain on disk, and the project can be restored to `active` at any time.

## Threads: Persistent AI Sessions with Context Continuity

Each forum post (thread) in a project's forum channel becomes a persistent AI session. This is where the actual interaction with Codex happens.

### How Threads Work

When you create a post in a project's forum channel:

1. Discodex detects the new thread and registers it in the database.
2. When you send a message, Discodex enqueues it as a **run job**.
3. The run job processor picks up the job, starts (or resumes) a Codex SDK thread, and passes your message as input.
4. Codex processes the request against the project's git repository.
5. The AI's response is posted back into the Discord thread.

### Context Continuity

Each Discord thread is linked to a Codex SDK thread via a stored `codexThreadId`. When you send a follow-up message, Discodex resumes the same Codex thread rather than starting a new one. This means:

- The AI remembers everything discussed earlier in the thread.
- File changes made in previous turns are visible in subsequent turns.
- You can have a multi-turn conversation that builds on itself over hours or days.

If you need to start fresh, `/thread reset_context` clears the stored Codex thread ID. The next message will start a new Codex session, though the Discord thread and its message history remain intact.

### Thread States

Threads have three possible statuses:

- **active** — Messages are processed normally.
- **paused** — Messages are ignored. Use `/thread pause` to pause and `/thread resume` to resume. This is useful when you want to discuss something in the thread without triggering the AI.
- **archived** — The thread is permanently frozen and cannot be processed.

## Workspaces and Worktrees

### The Main Repository

By default, every thread in a project operates against the same git repository (the `repository/` directory). This means all threads see the same files and the same git state. If one thread modifies a file and another thread reads it shortly after, the second thread sees the modification.

This is by design for many workflows — it models a shared development environment where everyone works on the same codebase. But it can be limiting when you want threads to work independently on different features or branches.

### Managed Worktrees

Git worktrees solve this problem. A worktree is a separate working directory linked to the same git repository but checked out to a different branch. Discodex supports managed worktrees that you create, list, and delete through the manager channel.

When a thread is configured to use a worktree (via `/thread settings set worktree_name:feature-x`), Codex operates in that worktree's directory instead of the main repository. This gives the thread its own isolated branch and file state.

**Creating a worktree** (in the manager channel):

```
create worktree feature-x for project my-app on branch feat/feature-x
```

**Assigning a worktree to a thread:**

```
/thread settings set worktree_name:feature-x
```

**Clearing the worktree assignment:**

```
/thread settings set worktree_name:-
```

Worktrees are stored at `<DISCODEX_WORKSPACE_ROOT>/<workspace-id>/worktree/<worktree-name>`.

## The Manager Channel: Control Plane

The manager channel is a regular Discord text channel that serves as the control plane for Discodex. Unlike project threads where you interact with Codex about code, the manager channel is where you manage the bot itself.

### How It Works

When you send a message in the manager channel, Discodex:

1. Passes your natural language request to a Codex session with a structured output schema.
2. Codex interprets your request and generates a plan (a list of actions).
3. If the plan involves mutations (creating, archiving, renaming), Discodex shows the proposed actions with **Confirm** / **Cancel** buttons.
4. After confirmation, Discodex executes the actions.

This two-step process (propose, then confirm) exists because manager actions can have significant side effects — creating Discord channels, initializing git repositories, archiving projects. The confirmation step prevents accidental mutations.

Read-only operations (like listing projects) execute immediately without confirmation.

### Manager Context

The manager channel maintains its own Codex session context (separate from any project thread). This means the manager "remembers" previous conversations, so you can refer to earlier requests naturally:

```
User: list projects
Bot:  Projects: my-app (active), old-api (archived)

User: restore old-api
Bot:  Proposed: restore project old-api. [Confirm] [Cancel]
```

## Settings Inheritance Chain

Discodex has a three-level settings inheritance system for thread runtime parameters:

```
Environment defaults → Project defaults → Thread settings
```

### Level 1: Environment Defaults

Set via environment variables (e.g., `DEFAULT_MODEL`, `DEFAULT_APPROVAL_POLICY`). These apply to all threads across all projects unless overridden.

### Level 2: Project Defaults

Set via the manager channel (e.g., "set defaults for project my-app: model o4-mini"). These override environment defaults for all threads in a specific project.

### Level 3: Thread Settings

Set via `/thread settings set` within a specific thread. These override both environment and project defaults for that thread only.

### How Resolution Works

When a thread processes a message, Discodex resolves each setting by checking the thread level first, then the project level, then the environment level. The first non-null value wins.

For example, if:

- Environment sets `DEFAULT_MODEL=o4-mini`
- Project "my-app" sets default model to `o3`
- Thread "Fix bug" doesn't set a model

Then "Fix bug" uses `o3` (from the project level).

But if:

- Thread "Research" in the same project sets model to `codex-mini`

Then "Research" uses `codex-mini` (from the thread level), ignoring the project default.

This inheritance system lets you establish sensible defaults at the environment level, customize per-project where needed, and override per-thread for special cases.

## Run Jobs and the Processing Queue

Discodex doesn't process messages synchronously. Instead, it uses a job queue:

1. When a message arrives in a project thread, it's enqueued as a **run job** with status `pending`.
2. The job processor picks up pending jobs and processes them sequentially.
3. During processing, the job status changes to `processing`.
4. When complete, the job moves to `done` (or `failed` if an error occurred).

### Why a Queue?

The queue exists for several reasons:

- **Rate limiting** — Codex API calls and Discord API calls both have rate limits. Sequential processing prevents overwhelming either API.
- **Crash recovery** — If the bot crashes mid-processing, stale jobs (stuck in `processing` for longer than `PROCESSING_STALE_MS`) are automatically recovered to `pending` on restart.
- **Ordering** — Messages are processed in the order they arrive, preserving conversation flow.
- **Observability** — Job status is tracked in the database, making it possible to query processing statistics.

### Progress Indicators

While a job is processing, Discodex posts a live progress message in the thread. This message updates periodically (controlled by `DISCORD_PROGRESS_UPDATE_INTERVAL_MS`) to show:

- Current status (running, completed, or failed)
- Recent events from the Codex session (tool calls, file operations)
- Token usage statistics on completion

The progress message is throttled to avoid Discord rate limits — updates are batched at the configured interval rather than sent for every event.

## Data Storage

Discodex stores all persistent state in a SQLite database managed through Prisma. The database location is controlled by `DISCODEX_STATE_DB_PATH` (default: `.data/discodex-state.sqlite`).

The database tracks:

- **Guild installations** — Category, manager channel, role IDs, and manager Codex thread IDs.
- **Projects** — Name, slug, Discord channel ID, workspace ID, status, and default settings.
- **Project threads** — Discord thread ID, Codex thread ID, status (active/paused/archived), and per-thread settings.
- **Run jobs** — Message processing queue with status tracking.
- **Manager actions** — Pending confirmation records for mutating manager operations.
- **User group policies** — Per-guild capability policy for the user role.
- **Role mappings** — Which Discord roles map to Discodex's admin and user groups.
- **Audit log entries** — Records of access control decisions.

### Database Management

Migrations are managed through Prisma:

```bash
# Apply pending migrations (required before first start and after updates)
pnpm run prisma:migrate:deploy

# Open Prisma Studio to browse the database
pnpm run prisma:studio

# Inspect database state
pnpm run db:inspect
```

The SQLite database file and all workspace data live under the `.data/` directory by default, making it easy to back up the entire bot state.

## Next Steps

- [Project Management](./04-project-management.md) — Complete guide to the manager channel and project operations.
- [Collaborative Threads](./05-collaborative-threads.md) — Day-to-day usage: sending messages, understanding responses, and working with attachments.
- [Thread Configuration](./06-thread-configuration.md) — Reference for all configurable thread parameters and the settings inheritance chain.
