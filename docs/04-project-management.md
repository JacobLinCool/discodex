# Project Management

The manager channel is Discodex's control plane — a dedicated Discord text channel where you manage projects, worktrees, and bot-level settings. This document covers everything you can do in the manager channel and how the interaction model works.

## Why a Natural Language Interface?

Most bots use slash commands with rigid argument structures for management operations. Discodex takes a different approach: you type natural language requests in the manager channel, and the bot interprets them using Codex.

This design choice exists for several reasons:

**Flexibility.** Manager operations often involve context that's hard to express in fixed command parameters. "Clone the frontend repo and name it web-app" is more natural than `/create-project name:web-app source:clone url:https://... branch:main`.

**Discoverability.** You don't need to memorize command syntax. If you can describe what you want in plain English, the bot will understand it.

**Context continuity.** The manager channel maintains a persistent Codex session. You can refer to previous messages naturally: "now archive the project I just created."

**Structured execution.** Despite the natural language input, the bot's output is structured. Codex generates a plan of typed actions (create_project, archive_project, etc.) that Discodex validates and executes programmatically. You get the convenience of natural language with the safety of structured operations.

## The Confirmation Workflow

Any manager operation that changes state — creating projects, archiving, renaming, creating or deleting worktrees — goes through a confirmation workflow:

1. You send a natural language request in the manager channel.
2. The bot interprets the request and proposes one or more actions.
3. The proposed actions are displayed with a summary and two buttons: **Confirm** and **Cancel**.
4. You (or any admin) click **Confirm** to execute, or **Cancel** to abort.

### Why Confirmation Exists

The confirmation step is a deliberate safety mechanism. Manager actions can have significant side effects:

- Creating a project generates a Discord forum channel and initializes a git repository on disk.
- Archiving a project stops all thread processing across potentially many active conversations.
- Deleting a worktree removes a git working directory.

Because the bot interprets natural language, there's always a possibility that it misunderstands your intent. The confirmation step lets you verify the proposed actions before they execute.

### Confirmation Expiry

Pending confirmations expire after a configurable timeout (default: 10 minutes, controlled by `MANAGER_ACTION_EXPIRES_MS`). If you don't click Confirm or Cancel within this window, the action record expires and you need to submit a new request.

This prevents stale confirmations from being accidentally executed hours or days later.

### Who Can Confirm

Anyone with the `manager_mutate` capability can click the Confirm or Cancel buttons — not just the person who made the original request. This allows for workflows where one team member proposes an action and another reviews and confirms it.

## Creating Projects

### New Repository

To create a project with a fresh, empty git repository:

```
create a project named my-api with a new git repository
```

Or more concisely:

```
create project my-api
```

If you don't specify a repository source, Discodex initializes a new empty git repository by default.

### Cloning an Existing Repository

To create a project from an existing remote repository:

```
create a project named my-api by cloning https://github.com/org/api.git
```

You can also specify a branch:

```
create a project named my-api by cloning https://github.com/org/api.git on branch develop
```

When cloning, Discodex runs `git clone` (with `--branch` and `--single-branch` if a branch is specified) and stores the result in the workspace directory.

### What Happens During Creation

When you confirm a project creation, Discodex:

1. Allocates a workspace ID (derived from the project name, e.g., `my-api`).
2. Creates the workspace directory structure: `repository/` and `worktree/`.
3. Initializes or clones the git repository.
4. Creates a Discord forum channel in the Discodex category.
5. Records the project in the database with status `active`.
6. Posts a welcome thread in the forum channel.

If any step fails (e.g., clone URL is unreachable, Discord API error), the entire operation rolls back — the workspace directory and Discord channel are cleaned up.

## Listing Projects

```
list projects
```

Or:

```
show all projects
```

This displays all projects in the guild, including their status (`active` or `archived`), channel reference, and workspace ID. This is a read-only operation and executes immediately without confirmation.

## Archiving Projects

```
archive project my-api
```

Archiving sets the project's status to `archived`. This means:

- New messages in the project's threads are no longer processed.
- The forum channel remains visible in Discord (Discodex doesn't delete channels).
- The workspace and git repository remain on disk.
- The project can be restored at any time.

Archiving is the safe way to deactivate a project without losing any data.

## Restoring Projects

```
restore project my-api
```

This sets an archived project's status back to `active`. Thread processing resumes, and new messages in threads will be picked up by the job queue.

## Renaming Projects

```
rename project my-api to backend-service
```

Renaming updates:

- The project name in the database.
- The Discord forum channel name (slugified to match Discord's naming rules).

The workspace ID and directory on disk remain unchanged — renaming is a cosmetic operation.

## Worktree Management

Worktrees allow multiple threads to work on different branches of the same project simultaneously, without interfering with each other.

### Why Worktrees?

Without worktrees, every thread in a project operates on the same repository directory. If Thread A modifies `config.js` and Thread B reads it shortly after, Thread B sees Thread A's changes. This is fine for sequential workflows but problematic when you want parallel, independent work.

Git worktrees solve this by creating separate working directories that share the same git history but can be checked out to different branches. Each worktree has its own independent file state.

### Creating Worktrees

```
create worktree feature-auth for project my-api on branch feat/auth
```

This creates:

- A new git worktree at `<workspace>/worktree/feature-auth/`.
- A new branch `feat/auth` starting from `HEAD` of the main repository.

You can also specify a starting reference:

```
create worktree hotfix for project my-api on branch fix/urgent from tag v1.2.0
```

### Listing Worktrees

```
list worktrees for project my-api
```

Shows all managed worktrees with their names and branch assignments.

### Deleting Worktrees

```
delete worktree feature-auth for project my-api
```

This removes the worktree directory and unlinks it from the git repository. The branch itself is not deleted — only the working directory.

> **Note:** If any threads are still configured to use the deleted worktree, their next run will fail. Make sure to clear the worktree assignment in those threads first (`/thread settings set worktree_name:-`).

### Using Worktrees in Threads

After creating a worktree, assign it to a thread:

```
/thread settings set worktree_name:feature-auth
```

All subsequent Codex runs in that thread will operate in the worktree's directory instead of the main repository. See [Thread Configuration](./06-thread-configuration.md) for details.

## Setting Project Defaults

You can set default thread parameters at the project level. These override environment-level defaults and are inherited by all threads in the project (unless the thread has its own override).

```
set defaults for project my-api: model o4-mini, approval_policy on-failure
```

The available default parameters are:

- `model`
- `reasoning_effort`
- `approval_policy`
- `sandbox_mode`
- `web_search_mode`
- `network_access_enabled`

See [Thread Configuration](./06-thread-configuration.md) for details on each parameter.

## Debug Mode

Debug mode shows the raw structured output schema that Codex generates in response to manager requests. This is useful for troubleshooting when the bot misinterprets your requests.

To enable:

```
/manager debug mode:on
```

To disable:

```
/manager debug mode:off
```

When debug mode is enabled, each manager response includes an additional message showing the raw JSON schema payload. This is visible to everyone in the manager channel.

Debug mode requires the `manager_debug_toggle` capability.

## Showing Status

You can ask for an overview of the guild's Discodex state:

```
show status
```

This displays:

- Total number of projects
- Count of active and archived projects
- Job queue statistics (pending, processing, done, failed)

## Tips for Natural Language Requests

The manager channel uses Codex to interpret your requests, so it's quite flexible. Here are some patterns that work well:

**Be specific about project names.** "Archive the api project" is better than "archive it" (unless the context is obvious from a recent message).

**Use the exact feature terms.** While the bot understands paraphrases, using terms like "project", "worktree", "archive", "restore", and "defaults" reduces ambiguity.

**One request at a time.** While the bot can propose multiple actions, complex multi-step requests are more likely to be misinterpreted. Prefer simple, focused requests.

**Leverage context.** The manager session remembers previous messages. You can say "now archive it" after creating a project, and the bot will know which project you mean.

**Check before confirming.** Always read the proposed action summary before clicking Confirm. The bot summarizes exactly what it will do.

## Required Capabilities

| Operation                                  | Required Capability    |
| ------------------------------------------ | ---------------------- |
| Sending any message in the manager channel | `manager_use`          |
| Confirming/canceling mutating actions      | `manager_mutate`       |
| Toggling debug mode (`/manager debug`)     | `manager_debug_toggle` |

Admins (guild owner, Discord administrators, members with the `discodex-admin` role) bypass these capability checks. See [Access Control](./07-access-control.md) for details.

## Next Steps

- [Collaborative Threads](./05-collaborative-threads.md) — Day-to-day usage: working with AI in shared threads.
- [Thread Configuration](./06-thread-configuration.md) — Reference for all configurable thread parameters.
- [Access Control](./07-access-control.md) — Configure who can use the manager channel and what they can do.
