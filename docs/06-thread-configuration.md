# Thread Configuration

Every thread in Discodex has a set of configurable parameters that control how Codex behaves during runs. This document is a complete reference for all settings — what they do, what values they accept, how to view and change them, and the security implications of each.

## Settings Inheritance

Thread settings follow a three-level inheritance chain:

```
Environment defaults → Project defaults → Thread settings
```

When Discodex resolves a setting for a thread run, it checks each level in order from most specific to least specific:

1. **Thread settings** — Set via `/thread settings set` in the thread. Highest priority.
2. **Project defaults** — Set via the manager channel (e.g., "set defaults for project my-api: model o4-mini"). Applied to all threads in the project unless the thread has its own override.
3. **Environment defaults** — Set via environment variables (e.g., `DEFAULT_MODEL`). Applied to all threads across all projects unless overridden at a higher level.

The first non-null value wins. If no level provides a value, the Codex SDK's built-in default is used.

### Viewing Effective Settings

To see the current settings for a thread:

```
/thread settings view
```

This displays the resolved values — the settings that will actually be used for the next run, after inheritance is applied.

### Why Three Levels?

The three-level system balances convenience with flexibility:

- **Environment level** establishes organization-wide defaults. Set `DEFAULT_SANDBOX_MODE=read-only` to make all threads read-only by default. This is the safety baseline.
- **Project level** customizes per-project. A trusted internal project might use `workspace-write` while an experimental project stays `read-only`.
- **Thread level** handles edge cases. A specific thread investigating a build issue might temporarily need `danger-full-access`, without changing the entire project's policy.

## Parameter Reference

### `model`

The Codex model to use for AI runs.

|                         |                                                          |
| ----------------------- | -------------------------------------------------------- |
| **Type**                | String (free-form model identifier)                      |
| **Set via**             | `/thread settings set model:<value>`                     |
| **Project default**     | Manager channel: "set defaults for project X: model ..." |
| **Environment default** | `DEFAULT_MODEL`                                          |
| **Codex SDK default**   | SDK's default model                                      |

This accepts any model identifier supported by the Codex SDK. The value is passed through without validation — if you specify an invalid model, the Codex API will return an error during the run.

### `reasoning_effort`

Controls how much "thinking" the model does before responding. Higher effort produces more thorough, carefully reasoned responses but takes longer and uses more tokens.

|                         |                                                                     |
| ----------------------- | ------------------------------------------------------------------- |
| **Type**                | Enum                                                                |
| **Values**              | `minimal`, `low`, `medium`, `high`, `xhigh`                         |
| **Set via**             | `/thread settings set reasoning_effort:<value>`                     |
| **Project default**     | Manager channel: "set defaults for project X: reasoning_effort ..." |
| **Environment default** | `DEFAULT_REASONING_EFFORT`                                          |
| **Codex SDK default**   | SDK's default                                                       |

**Guidelines:**

- `minimal` / `low` — Good for simple, straightforward tasks like formatting, renaming, or answering factual questions about code.
- `medium` — A balanced default for most tasks.
- `high` / `xhigh` — Best for complex tasks requiring deep analysis: architectural decisions, bug investigation in unfamiliar codebases, or multi-step refactoring.

### `approval_policy`

Controls whether Codex needs human approval before executing actions (running commands, writing files).

|                         |                                                                    |
| ----------------------- | ------------------------------------------------------------------ |
| **Type**                | Enum                                                               |
| **Values**              | `never`, `on-request`, `on-failure`, `untrusted`                   |
| **Set via**             | `/thread settings set approval_policy:<value>`                     |
| **Project default**     | Manager channel: "set defaults for project X: approval_policy ..." |
| **Environment default** | `DEFAULT_APPROVAL_POLICY`                                          |
| **Codex SDK default**   | SDK's default                                                      |

**Values explained:**

- **`never`** — Codex executes all actions autonomously without asking for approval. Use this for maximum speed when you trust the AI's judgment.
- **`on-request`** — Codex asks for approval only when explicitly instructed to in the conversation.
- **`on-failure`** — Codex acts autonomously but asks for approval when a previous attempt failed. This is a pragmatic middle ground — it lets the AI work freely on straightforward tasks but pauses when things go wrong.
- **`untrusted`** — Codex asks for approval before every action. Use this for maximum safety or when working with sensitive systems.

**Security consideration:** In a Discord context, "approval" in the Codex sense still means the AI proceeds autonomously — there is no interactive approval UI in Discodex threads. The `approval_policy` controls Codex's internal behavior. For true action gating, use `sandbox_mode` instead.

### `sandbox_mode`

Controls what Codex is allowed to do on the filesystem.

|                         |                                                                 |
| ----------------------- | --------------------------------------------------------------- |
| **Type**                | Enum                                                            |
| **Values**              | `read-only`, `workspace-write`, `danger-full-access`            |
| **Set via**             | `/thread settings set sandbox_mode:<value>`                     |
| **Project default**     | Manager channel: "set defaults for project X: sandbox_mode ..." |
| **Environment default** | `DEFAULT_SANDBOX_MODE`                                          |
| **Codex SDK default**   | SDK's default                                                   |

**Values explained:**

- **`read-only`** — Codex can read files but cannot write to any files or execute commands that modify the filesystem. This is the safest mode. Use it for code review, analysis, and research tasks.
- **`workspace-write`** — Codex can read and write files within the project workspace (the repository or worktree directory). It cannot modify files outside the workspace. This is the recommended mode for active development.
- **`danger-full-access`** — Codex has unrestricted filesystem access. It can read and write any file the bot process has permission to access. **Use with extreme caution** — this mode is appropriate only for tasks that genuinely require system-wide access.

**Security consideration:** The sandbox mode name `danger-full-access` is intentionally alarming. Granting full access to an AI agent in a shared server environment carries real risk. Prefer `workspace-write` unless you have a specific, well-understood need for full access.

### `web_search_mode`

Controls whether Codex can search the web during runs.

|                         |                                                                    |
| ----------------------- | ------------------------------------------------------------------ |
| **Type**                | Enum                                                               |
| **Values**              | `disabled`, `cached`, `live`                                       |
| **Set via**             | `/thread settings set web_search_mode:<value>`                     |
| **Project default**     | Manager channel: "set defaults for project X: web_search_mode ..." |
| **Environment default** | `DEFAULT_WEB_SEARCH_MODE`                                          |
| **Codex SDK default**   | SDK's default                                                      |

**Values explained:**

- **`disabled`** — No web search. Codex works only with what's in the repository and its training data.
- **`cached`** — Web search results may come from a cache.
- **`live`** — Real-time web search. Codex can query the web for current documentation, package versions, API references, etc.

### `network_access_enabled`

Controls whether Codex can make network requests during runs (beyond web search).

|                         |                                                                           |
| ----------------------- | ------------------------------------------------------------------------- |
| **Type**                | Boolean                                                                   |
| **Values**              | `true`, `false`                                                           |
| **Set via**             | `/thread settings set network_access_enabled:<true\|false>`               |
| **Project default**     | Manager channel: "set defaults for project X: network_access_enabled ..." |
| **Environment default** | `DEFAULT_NETWORK_ACCESS_ENABLED`                                          |
| **Default value**       | `false`                                                                   |

When enabled, Codex can make HTTP requests, access APIs, download packages, etc. When disabled, network access is blocked.

**Security consideration:** Enabling network access means the AI can reach external services. In a sandboxed environment, this is usually fine. In a production-adjacent environment, be mindful of what the AI might access.

### `worktree_name`

Specifies which managed worktree the thread should use for Codex runs.

|               |                                             |
| ------------- | ------------------------------------------- |
| **Type**      | String or null                              |
| **Set via**   | `/thread settings set worktree_name:<name>` |
| **Clear via** | `/thread settings set worktree_name:-`      |
| **Default**   | `null` (uses main repository)               |

When set, Codex operates in the specified worktree's directory instead of the main repository. The worktree must exist — use the manager channel to create one first (see [Project Management](./04-project-management.md#worktree-management)).

The special value `-` clears the worktree assignment, returning the thread to the main repository.

**Note:** `worktree_name` is a thread-level-only setting. It cannot be set as a project default or environment default.

## Viewing Settings

```
/thread settings view
```

This shows the current resolved settings for the thread, including:

- Model
- Reasoning effort
- Approval policy
- Sandbox mode
- Web search mode
- Network access
- Worktree name

The values shown are the effective values after inheritance resolution.

## Changing Settings

```
/thread settings set model:o4-mini reasoning_effort:high sandbox_mode:workspace-write
```

You can set one or more parameters in a single command. Only the specified parameters are updated — unmentioned parameters retain their current values.

Changes take effect immediately for the next Codex run. In-progress runs are not affected.

## Security Considerations Summary

| Setting                  | Risk Level | Notes                                                                                                    |
| ------------------------ | ---------- | -------------------------------------------------------------------------------------------------------- |
| `model`                  | Low        | Model choice affects cost and capability but not security.                                               |
| `reasoning_effort`       | Low        | Affects cost and latency only.                                                                           |
| `approval_policy`        | Medium     | Controls AI autonomy. Note that Discord threads don't support interactive approval.                      |
| `sandbox_mode`           | **High**   | `danger-full-access` grants unrestricted filesystem access. Default to `read-only` or `workspace-write`. |
| `web_search_mode`        | Low-Medium | `live` search sends queries to the web. Consider data sensitivity.                                       |
| `network_access_enabled` | Medium     | Enables outbound network requests from the AI.                                                           |
| `worktree_name`          | Low        | Only affects which directory Codex operates in.                                                          |

For a secure default configuration, consider setting these environment defaults:

```env
DEFAULT_SANDBOX_MODE=read-only
DEFAULT_APPROVAL_POLICY=on-failure
DEFAULT_WEB_SEARCH_MODE=disabled
DEFAULT_NETWORK_ACCESS_ENABLED=false
```

This gives you a restrictive baseline that can be relaxed per-project or per-thread as needed.

## Required Capabilities

| Operation               | Required Capability    |
| ----------------------- | ---------------------- |
| `/thread settings view` | `thread_settings_view` |
| `/thread settings set`  | `thread_settings_set`  |

Admins bypass capability checks. See [Access Control](./07-access-control.md) for details.

## Next Steps

- [Access Control](./07-access-control.md) — Configure who can view and change settings.
- [Project Management](./04-project-management.md) — Set project-level defaults from the manager channel.
- [Collaborative Threads](./05-collaborative-threads.md) — Day-to-day usage of threads.
