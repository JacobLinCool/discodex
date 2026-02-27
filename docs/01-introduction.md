# Introduction to Discodex

## What is Discodex?

Discodex (Discord + Codex) is a Discord bot that brings AI-assisted software development into your team's Discord server. It connects OpenAI's Codex — a powerful AI coding agent — to Discord's collaborative infrastructure, letting your entire team interact with AI development sessions in shared, visible threads.

Instead of each developer running AI tools alone in their terminal, Discodex makes AI coding a team activity. Every prompt, every response, and every code change happens in Discord threads that any team member can watch, contribute to, or learn from.

## The Problem Discodex Solves

Modern AI coding tools are powerful, but they share a set of limitations that become painful in team environments:

**Single-user by design.** Tools like Codex CLI run in one developer's terminal. When a teammate asks "what did the AI do?", the answer requires copying logs, sharing screenshots, or scheduling a screen-share. The AI's work is invisible to everyone except the person who ran the command.

**Terminal-bound.** You need a local development environment set up — the right Node.js version, the right dependencies, SSH keys, access tokens. You can't casually ask the AI to look at a bug from your phone, from a browser, or from a machine that isn't set up for development.

**No shared context.** When two developers each run AI sessions against the same codebase, neither session knows about the other. There's no coordination, no shared history, and no way for a junior developer to observe how a senior developer prompts the AI.

Discodex addresses each of these problems by placing the AI behind Discord's existing collaboration infrastructure — channels, threads, roles, and permissions.

## Design Philosophy

Discodex is built around five principles:

### Collaborative

Every AI session runs inside a Discord thread. Anyone with access to the thread can see the full conversation — every prompt, every AI response, every intermediate step. Team members can jump into any thread and add their own messages, redirect the AI, or ask follow-up questions. This turns AI-assisted development from a solitary activity into a collaborative one.

### Transparent

Discodex shows its work. When the AI processes a request, a live progress indicator displays what's happening — which tools are being called, which files are being read, what commands are being executed. When the session completes, a detailed log file is attached to the thread. There are no hidden actions.

### Remote

Because everything runs through Discord, you can interact with Discodex from anywhere Discord works — desktop, browser, mobile. You don't need a local development environment. The actual code execution happens on the server where Discodex is hosted, not on your local machine.

### Full-Powered

Discodex doesn't limit what Codex can do. It passes through the full set of Codex capabilities — file editing, command execution, web search, vision (image understanding), and multi-turn conversations with persistent context. You get the same AI capabilities you'd have in the terminal, but accessible through Discord.

### Sandboxed

Despite being full-powered, Discodex provides control over what the AI is allowed to do. Sandbox modes restrict file system access, approval policies control whether the AI can execute commands autonomously, and network access can be enabled or disabled. These controls exist at the environment level, the project level, and the individual thread level.

## How It Works

Discodex maps Discord's organizational structure to development workflows:

```
Discord Server (Guild)
  └── discodex-projects (Category)
        ├── discodex-manager (Text Channel) ─── Control plane
        ├── project-api (Forum Channel) ─────── Project: API
        │     ├── Thread: Fix auth bug ──────── AI session
        │     └── Thread: Add rate limiting ─── AI session
        └── project-frontend (Forum Channel) ── Project: Frontend
              └── Thread: Dark mode ─────────── AI session
```

1. **Category** — A Discord category groups all Discodex channels together. Created by `/init`.
2. **Manager channel** — A text channel where admins manage projects using natural language. "Create a project named API" or "archive project frontend."
3. **Projects** — Each project is a Discord forum channel backed by a git repository on the server's filesystem. The repository can be newly initialized or cloned from a remote.
4. **Threads** — Each forum post is a persistent AI session. Messages you send become prompts to Codex. Codex's responses appear as bot messages. The conversation maintains context across messages, so the AI remembers what was discussed earlier in the thread.

Behind the scenes, Discodex manages workspaces on disk, queues messages for processing, tracks thread state in a SQLite database, and orchestrates Codex sessions through the SDK.

## Who This Documentation Is For

This documentation is for two audiences:

- **Server administrators** who need to set up Discodex, configure projects, manage access control, and understand the system's architecture.
- **Team members** who use Discodex day-to-day — sending messages in threads, understanding AI responses, and working with thread settings.

If you're looking for development documentation (contributing to Discodex's source code, running tests, or understanding the internals), see the [README.md](../README.md) in the repository root.

## Next Steps

- [Getting Started](./02-getting-started.md) — Set up Discodex from scratch, from creating a Discord application to your first AI conversation.
- [Core Concepts](./03-core-concepts.md) — Understand the mental model: how Discord structures map to development workflows.
- [Collaborative Threads](./05-collaborative-threads.md) — Learn day-to-day usage: sending messages, understanding responses, and working with attachments.
