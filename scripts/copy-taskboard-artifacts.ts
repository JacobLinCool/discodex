import { cpSync, existsSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import path from "node:path";

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, "dist");
const TARGET_DIR = path.join(
    ROOT_DIR,
    "skills",
    "taskboard-multiwork",
    "artifacts",
);

const TARGET_TASK_FILES = [
    "task.mjs",
    "task.d.mts",
    "cli.mjs",
    "cli.d.mts",
];

function ensureArtifactsDirectory() {
    if (existsSync(TARGET_DIR)) {
        rmSync(TARGET_DIR, { recursive: true, force: true });
    }
    mkdirSync(TARGET_DIR, { recursive: true });
}

function copyArtifacts() {
    const distFiles = existsSync(DIST_DIR)
        ? new Set(readdirSync(DIST_DIR))
        : new Set<string>();

    const copied: string[] = [];

    for (const file of TARGET_TASK_FILES) {
        if (!distFiles.has(file)) continue;
        cpSync(path.join(DIST_DIR, file), path.join(TARGET_DIR, file));
        copied.push(file);
    }

    return copied;
}

function main() {
    ensureArtifactsDirectory();
    const copied = copyArtifacts();
    if (copied.length === 0) {
        console.warn("No taskboard artifacts found in dist. Did tsdown include task entries?");
        return;
    }
    console.log(
        `Copied taskboard artifacts to ${path.relative(ROOT_DIR, TARGET_DIR)}: ${copied.join(", ")}`,
    );
}

main();
