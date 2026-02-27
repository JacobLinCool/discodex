# Collaborative Threads

Threads are where the day-to-day work happens in Discodex. Each thread is a persistent AI conversation where your team interacts with Codex about a specific project. This document covers everything you need to know about working with threads — from creating them to understanding responses, using attachments, and managing thread state.

## What Makes Threads Collaborative

The defining feature of Discodex threads is that they are shared spaces. This might seem obvious — Discord threads have always been shared — but it represents a fundamental shift in how AI-assisted development works.

### Visibility

In a typical CLI-based agentic coding tool, the conversation happens in one developer's terminal. When that developer closes the terminal, the conversation is effectively gone (or buried in local logs). Other team members never see the prompts, the reasoning, or the AI's intermediate steps.

In Discodex, everything happens in Discord. Every prompt is a visible message. Every response is a visible reply. The progress indicator shows what Codex is doing in real time. The completion log is attached as a file. A team member who joins the thread hours later can scroll up and understand the full history of what happened.

### Multi-User Participation

Multiple team members can participate in the same thread. This enables several workflows:

- **Pair prompting.** One developer sends a prompt, another reviews the response and sends a follow-up correction or refinement.
- **Handoffs.** A developer starts a complex task in the morning, and a colleague continues in the afternoon by sending messages in the same thread.
- **Learning.** A junior developer watches how a senior developer interacts with Codex, learning effective prompting patterns from the visible conversation history.
- **Review.** A team lead reviews the AI's work by reading the thread history, without needing to check out code locally.

### Persistent Context

Each thread maintains a Codex session that persists across messages. The AI remembers everything discussed in the thread — which files were read, what changes were made, what questions were answered. This allows for natural, multi-turn conversations:

```
User: What does the auth middleware do?
Bot:  [explains the auth middleware]

User: Can you add rate limiting to it?
Bot:  [modifies the auth middleware to add rate limiting]

User: Actually, make it configurable — use environment variables for the rate limit
Bot:  [refactors to use environment variables, knowing exactly which file was modified]
```

The context persists even if you leave and come back later — it's stored on the server, not in memory.

## Creating Threads

To start a new AI conversation:

1. Navigate to a project's forum channel (e.g., `my-api`).
2. Create a new post. Give it a descriptive title — this becomes the thread name.
3. Write your initial message in the post body.

Good thread titles help your team navigate the project's conversation history:

- "Fix authentication timeout bug"
- "Add user profile endpoint"
- "Research caching strategies"
- "Code review: PR #42"

Your initial message is processed as the first prompt to Codex. Subsequent messages in the thread become follow-up prompts.

## Sending Messages

Every non-bot message sent in a project thread is treated as a prompt to Codex. When you send a message:

1. Discodex enqueues it as a run job.
2. The job processor picks it up and forwards it to the Codex SDK.
3. Codex processes the prompt against the project's repository (or worktree).
4. The response appears in the thread.

### Message Content

You can write anything you would write to an agentic coding assistant:

- **Questions:** "What does this function do?" or "Why is this test failing?"
- **Instructions:** "Add input validation to the signup form" or "Refactor this to use async/await."
- **Context:** "The client reported that login fails on Safari. The error is..." or "Here's the API spec we need to implement."

### Metadata

Discodex prepends metadata to each message before sending it to Codex, including the Discord guild ID, channel ID, thread ID, and the author's Discord user ID. This metadata helps Codex understand the collaborative context — who sent the message and where the conversation is happening.

## Understanding Responses

When Codex finishes processing your message, you'll see up to three elements in the thread:

### 1. Progress Indicator

While the job is running, a live progress message appears in the thread. This message updates periodically to show:

- **Status:** Running, completed, or failed.
- **Recent events:** What Codex is doing — reading files, executing commands, writing code. Up to 8 recent events are shown (configurable via `DISCORD_PROGRESS_MAX_RECENT_EVENTS`).
- **Usage statistics:** Token counts appear when the run completes.

The progress message updates at a throttled interval (default: every 2.5 seconds, controlled by `DISCORD_PROGRESS_UPDATE_INTERVAL_MS`) to avoid Discord rate limiting.

Progress updates can be disabled entirely by setting `DISCORD_PROGRESS_UPDATES_ENABLED=false`.

### 2. Final Output

After processing completes, the AI's response appears as one or more bot messages. Long responses are automatically split into chunks (default max: 1800 characters per message, controlled by `REPLY_CHUNK_SIZE`) to fit within Discord's message length limit.

If Codex has no text output (e.g., it only performed file operations silently), the response will be "Discodex has no output."

### 3. Log File

When progress updates are enabled, a detailed log file is attached to the progress message upon completion. The log file (named `discodex-run-<message-id>.md`) contains:

- Full event history from the Codex session
- Token usage breakdown
- Error details (if the run failed)

This log file is your detailed audit trail for what happened during the run.

### Failed Runs

If a run fails, you'll see:

- The progress message updated with a "failed" status and the error reason.
- A separate failure message with the error details.
- The log file attached with full diagnostic information.

Common failure reasons:

- Thread is paused (use `/thread resume` first)
- Project is archived
- Codex authentication is invalid or expired
- Network errors
- Codex API errors

## Working with Attachments

Discodex supports Discord message attachments. When you attach files to your message, they are downloaded to a temporary directory and made available to Codex as part of the input.

### Images

Images are passed to Codex as vision input. This enables powerful workflows:

- **Screenshot debugging:** Attach a screenshot of a UI bug and say "Fix this layout issue."
- **Design implementation:** Attach a design mockup and say "Implement this component."
- **Error analysis:** Attach a screenshot of an error message and say "What's causing this?"

Supported image types include PNG, JPEG, GIF, and WebP.

### Code Files and Documents

Non-image attachments are included as file references in the Codex input. You can attach:

- Source code files
- Configuration files
- Text documents
- JSON/YAML data files

The attached files are placed in a temporary directory that Codex can access during the run. This is useful for providing reference material or input data that isn't in the project repository.

### Attachment Cleanup

Temporary attachment files are automatically cleaned up after the run completes (or fails). They don't persist on disk beyond the processing of that single message.

## Thread Controls

### Pause and Resume

```
/thread pause
```

Pausing a thread stops Discodex from processing new messages. Messages sent while the thread is paused are ignored — they are not queued for later processing.

This is useful when you want to:

- Have a human discussion in the thread without triggering the AI
- Temporarily stop processing while you investigate an issue
- Prevent accidental AI runs in a sensitive thread

```
/thread resume
```

Resuming a paused thread allows new messages to be processed again. Messages sent during the pause window are not retroactively processed — only new messages sent after resuming will trigger Codex runs.

### Reset Context

```
/thread reset_context
```

This clears the stored Codex thread ID, causing the next message to start a fresh Codex session. The Discord thread and all its messages remain intact — only the AI's context is reset.

Use this when:

- The AI seems confused or stuck in an unproductive loop
- You want to start a new line of investigation in the same thread
- The conversation has drifted so far from the original topic that context is hurting more than helping

After resetting, the AI won't remember anything from previous messages in the thread. It starts with a clean slate.

## Working with Worktrees in Threads

By default, all threads in a project operate against the project's main repository. To use a worktree instead:

```
/thread settings set worktree_name:feature-auth
```

This redirects all Codex runs in the thread to the worktree's directory. The AI operates on the worktree's branch and file state, independent of the main repository and other worktrees.

To switch back to the main repository:

```
/thread settings set worktree_name:-
```

The `-` value clears the worktree assignment.

See [Core Concepts: Workspaces and Worktrees](./03-core-concepts.md#workspaces-and-worktrees) and [Project Management: Worktree Management](./04-project-management.md#worktree-management) for more on creating and managing worktrees.

## Parallel Threads on One Project

You can have multiple active threads in the same project. Each thread:

- Has its own Codex session with independent context
- Can be configured with different settings (model, approval policy, etc.)
- Can be assigned to different worktrees for branch isolation
- Is processed independently through the job queue

This enables parallel workflows:

- **Feature development:** One thread works on authentication while another works on the API endpoints.
- **Bug investigation:** Multiple threads investigate different potential causes of the same bug.
- **Comparison:** Two threads try different approaches to the same problem, letting the team compare results.

### Concurrency Considerations

While threads are independent at the Codex level, they share the underlying job queue. Jobs are processed sequentially, so if Thread A sends a message while Thread B's job is running, Thread A's message waits in the queue until Thread B's job completes.

If multiple threads share the same repository (no worktrees), they also share filesystem state. A modification made by Thread A is visible to Thread B's next run. Use worktrees for true isolation.

## Practical Scenarios

### Bug Fix Workflow

1. Create a thread: "Fix login timeout on slow connections"
2. Describe the bug: "Users report that login fails after 5 seconds on slow connections. The error is 'request timed out.' Here's the relevant log..."
3. Let Codex investigate: It reads the auth code, identifies the timeout setting, and proposes a fix.
4. Follow up: "Can you also add a retry mechanism?" — Codex remembers the file and modifies it further.
5. Review: Other team members read the thread to understand the fix.

### Code Review Workflow

1. Create a thread: "Review changes in feature branch"
2. Assign the feature worktree: `/thread settings set worktree_name:feature-x`
3. Ask: "Review the changes in this branch compared to main. Focus on security and performance."
4. Follow up: "What about the error handling in the new endpoint?"

### Research Workflow

1. Create a thread: "Research caching strategies"
2. Ask: "What caching libraries are commonly used with Express.js? Compare Redis vs in-memory caching for our use case."
3. Follow up: "How would we implement Redis caching in our existing middleware?"
4. The thread becomes a reference document for the team's caching decision.

## Required Capabilities

| Operation                   | Required Capability    |
| --------------------------- | ---------------------- |
| Sending messages in threads | `thread_chat`          |
| Viewing thread settings     | `thread_settings_view` |
| Modifying thread settings   | `thread_settings_set`  |
| Pausing or resuming threads | `thread_pause_resume`  |
| Resetting thread context    | `thread_reset_context` |

Admins bypass all capability checks. See [Access Control](./07-access-control.md) for details.

## Next Steps

- [Thread Configuration](./06-thread-configuration.md) — Reference for all configurable thread parameters.
- [Access Control](./07-access-control.md) — Configure who can use threads and what they can do.
- [Project Management](./04-project-management.md) — Manage projects and worktrees from the manager channel.
