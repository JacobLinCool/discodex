import { EventEmitter } from "eventemitter3";
import { execa } from "execa";
import type { AppConfig } from "../config.js";
import type { CodexErr, CodexEvent } from "./types.js";

type CodexRuntimeConfig = Pick<AppConfig, "CODEX_BIN" | "BOT_WORKSPACES">;

export type CodexRunnerOptions = {
    initialThreadId?: string;
    onThreadIdUpdate?: (threadId: string) => void;
};

export type CodexRunnerEvents = {
    start: [prompt: string];
    thread: [threadId: string];
    itemCompleted: [text: string];
    stdout: [chunk: string];
    stderr: [chunk: string];
    done: [result: string];
    failed: [error: Error];
};

export class CodexRunner extends EventEmitter<CodexRunnerEvents> {
    private codexThreadId: string | undefined;

    constructor(
        private readonly config: CodexRuntimeConfig,
        private readonly options: CodexRunnerOptions = {},
    ) {
        super();
        this.codexThreadId = options.initialThreadId;
        if (this.codexThreadId) this.emit("thread", this.codexThreadId);
    }

    async run(prompt: string) {
        this.emit("start", prompt);

        let output = "";
        let stderr = "";
        let stdoutBuffer = "";
        const args = this.codexThreadId
            ? [
                  "exec",
                  "resume",
                  "--json",
                  "--skip-git-repo-check",
                  this.codexThreadId,
                  prompt,
              ]
            : ["exec", "--json", "--skip-git-repo-check", prompt];
        const proc = execa(this.config.CODEX_BIN, args, {
            cwd: this.config.BOT_WORKSPACES,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });

        const parseEventLine = (line: string) => {
            const text = line.trim();
            if (!text) return;
            try {
                const event = JSON.parse(text) as CodexEvent;
                if (event.thread_id) {
                    this.codexThreadId = String(event.thread_id);
                    this.emit("thread", this.codexThreadId);
                    this.options.onThreadIdUpdate?.(this.codexThreadId);
                }
                if (
                    event.type === "item.completed" &&
                    typeof event.item?.text === "string"
                ) {
                    output = event.item.text;
                    this.emit("itemCompleted", output);
                }
            } catch {}
        };

        proc.stdout?.on("data", (chunk) => {
            const text = String(chunk);
            this.emit("stdout", text);
            stdoutBuffer += text;
            const lines = stdoutBuffer.split("\n");
            stdoutBuffer = lines.pop() ?? "";
            for (const line of lines) parseEventLine(line);
        });

        proc.stderr?.on("data", (chunk) => {
            const text = String(chunk);
            stderr += text;
            this.emit("stderr", text);
        });

        try {
            const result = await proc;
            if (stdoutBuffer.trim()) parseEventLine(stdoutBuffer);
            const stdout =
                typeof result.stdout === "string" ? result.stdout.trim() : "";
            const resolved = output || stdout || "Codex has no output";
            this.emit("done", resolved);
            return resolved;
        } catch (error) {
            const execaErr = error as CodexErr;
            const reason = (
                stderr ||
                execaErr.stderr ||
                execaErr.message ||
                `Codex exit code ${execaErr.exitCode || "unknown"}`
            ).trim();
            const failure = new Error(reason || "Codex execution failed");
            this.emit("failed", failure);
            throw failure;
        }
    }
}
