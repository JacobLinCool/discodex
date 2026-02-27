import { existsSync } from "node:fs";
import { mkdir, readdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";

const IDENTIFIER_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,63})$/;
const MAX_WORKSPACE_ID_ATTEMPTS = 10_000;

export type RepositorySource =
    | {
          type: "init";
      }
    | {
          type: "clone";
          source: string;
          branch?: string | null;
      };

export type ManagedWorkspacePaths = {
    workspaceRootPath: string;
    workspacePath: string;
    repositoryPath: string;
    worktreeRootPath: string;
};

export type ManagedWorktree = {
    name: string;
    path: string;
    branch: string | null;
    head: string | null;
};

export type ManagedWorkspaceRuntime = {
    workspaceRoot: string;
    resolvePaths: (workspaceId: string) => ManagedWorkspacePaths;
    resolveWorkingDirectory: (
        workspaceId: string,
        worktreeName: string | null,
    ) => string;
    allocateWorkspaceId: (args: {
        baseName: string;
        isTaken: (workspaceId: string) => Promise<boolean>;
    }) => Promise<string>;
    createRepository: (args: {
        workspaceId: string;
        source: RepositorySource;
    }) => Promise<ManagedWorkspacePaths>;
    removeWorkspace: (workspaceId: string) => Promise<void>;
    assertGitRepository: (directoryPath: string) => Promise<void>;
    createWorktree: (args: {
        workspaceId: string;
        worktreeName: string;
        branchName: string;
        startRef?: string | null;
    }) => Promise<ManagedWorktree>;
    listWorktrees: (workspaceId: string) => Promise<ManagedWorktree[]>;
    deleteWorktree: (args: {
        workspaceId: string;
        worktreeName: string;
    }) => Promise<void>;
    assertWorktreeExists: (args: {
        workspaceId: string;
        worktreeName: string;
    }) => Promise<void>;
};

function ensureInside(rootPath: string, targetPath: string, label: string) {
    const relative = path.relative(rootPath, targetPath);
    if (
        relative === "" ||
        (!relative.startsWith("..") && !path.isAbsolute(relative))
    ) {
        return;
    }

    throw new Error(`${label} escapes configured root: ${targetPath}`);
}

function normalizeIdentifier(input: string, label: string) {
    const normalized = input.trim().toLowerCase();
    if (!IDENTIFIER_PATTERN.test(normalized)) {
        throw new Error(
            `${label} must match ${IDENTIFIER_PATTERN.source}: ${input}`,
        );
    }
    return normalized;
}

function normalizeWorkspaceBaseName(input: string) {
    const normalized = input
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[._-]+|[._-]+$/g, "");

    if (!normalized) {
        return "workspace";
    }

    if (/^[a-z0-9]/.test(normalized)) {
        return normalized.slice(0, 64);
    }

    return `w-${normalized.slice(0, 62)}`;
}

async function assertDirectoryExists(directoryPath: string, label: string) {
    if (!existsSync(directoryPath)) {
        throw new Error(`${label} does not exist: ${directoryPath}`);
    }
}

async function assertPathMissing(targetPath: string, label: string) {
    if (existsSync(targetPath)) {
        throw new Error(`${label} already exists: ${targetPath}`);
    }
}

async function isGitRepository(directoryPath: string) {
    try {
        const result = await execa(
            "git",
            ["rev-parse", "--is-inside-work-tree"],
            {
                cwd: directoryPath,
            },
        );
        return result.stdout.trim() === "true";
    } catch {
        return false;
    }
}

function parseWorktreePorcelain(raw: string) {
    const entries: Array<Record<string, string>> = [];
    let current: Record<string, string> = {};

    for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) {
            if (Object.keys(current).length > 0) {
                entries.push(current);
                current = {};
            }
            continue;
        }

        const spaceIndex = line.indexOf(" ");
        if (spaceIndex <= 0) {
            continue;
        }

        const key = line.slice(0, spaceIndex);
        const value = line.slice(spaceIndex + 1).trim();
        current[key] = value;
    }

    if (Object.keys(current).length > 0) {
        entries.push(current);
    }

    return entries;
}

export function createManagedWorkspaceRuntime(
    workspaceRoot: string,
): ManagedWorkspaceRuntime {
    const resolvedWorkspaceRoot = path.resolve(workspaceRoot);

    function resolvePaths(workspaceId: string): ManagedWorkspacePaths {
        const normalizedWorkspaceId = normalizeIdentifier(
            workspaceId,
            "workspace-id",
        );

        const workspacePath = path.resolve(
            resolvedWorkspaceRoot,
            normalizedWorkspaceId,
        );
        const repositoryPath = path.resolve(workspacePath, "repository");
        const worktreeRootPath = path.resolve(workspacePath, "worktree");

        ensureInside(
            resolvedWorkspaceRoot,
            workspacePath,
            "workspace path",
        );
        ensureInside(
            resolvedWorkspaceRoot,
            repositoryPath,
            "repository path",
        );
        ensureInside(
            resolvedWorkspaceRoot,
            worktreeRootPath,
            "worktree root path",
        );

        return {
            workspaceRootPath: resolvedWorkspaceRoot,
            workspacePath,
            repositoryPath,
            worktreeRootPath,
        };
    }

    function resolveWorkingDirectory(
        workspaceId: string,
        worktreeName: string | null,
    ) {
        const paths = resolvePaths(workspaceId);
        if (worktreeName === null) {
            return paths.repositoryPath;
        }

        const normalizedWorktreeName = normalizeIdentifier(
            worktreeName,
            "worktree-name",
        );

        const worktreePath = path.resolve(
            paths.worktreeRootPath,
            normalizedWorktreeName,
        );
        ensureInside(paths.worktreeRootPath, worktreePath, "worktree path");
        return worktreePath;
    }

    async function allocateWorkspaceId(args: {
        baseName: string;
        isTaken: (workspaceId: string) => Promise<boolean>;
    }) {
        const base = normalizeWorkspaceBaseName(args.baseName);

        for (let index = 0; index < MAX_WORKSPACE_ID_ATTEMPTS; index += 1) {
            const suffix = index === 0 ? "" : `-${index + 1}`;
            const candidate = `${base}${suffix}`;
            const normalizedCandidate = normalizeIdentifier(
                candidate,
                "workspace-id",
            );

            const taken = await args.isTaken(normalizedCandidate);
            if (taken) {
                continue;
            }

            const candidatePath = path.resolve(
                resolvedWorkspaceRoot,
                normalizedCandidate,
            );
            if (existsSync(candidatePath)) {
                continue;
            }

            return normalizedCandidate;
        }

        throw new Error(
            `unable to allocate a unique workspace-id from base: ${args.baseName}`,
        );
    }

    async function createRepository(args: {
        workspaceId: string;
        source: RepositorySource;
    }) {
        const paths = resolvePaths(args.workspaceId);

        await mkdir(paths.workspacePath, { recursive: true });

        if (args.source.type === "init") {
            await mkdir(paths.repositoryPath, { recursive: true });
            await execa("git", ["init"], {
                cwd: paths.repositoryPath,
            });
        } else {
            const cloneSource = args.source.source.trim();
            if (!cloneSource) {
                throw new Error("clone source is required");
            }

            await assertPathMissing(paths.repositoryPath, "repository path");
            await mkdir(path.dirname(paths.repositoryPath), { recursive: true });

            const command = ["clone"];
            if (args.source.branch?.trim()) {
                command.push(
                    "--branch",
                    args.source.branch.trim(),
                    "--single-branch",
                );
            }
            command.push(cloneSource, paths.repositoryPath);

            await execa("git", command, {
                cwd: paths.workspacePath,
            });
        }

        await mkdir(paths.worktreeRootPath, { recursive: true });
        await assertGitRepository(paths.repositoryPath);
        return paths;
    }

    async function removeWorkspace(workspaceId: string) {
        const paths = resolvePaths(workspaceId);
        await rm(paths.workspacePath, { recursive: true, force: true });
    }

    async function assertGitRepository(directoryPath: string) {
        const resolved = path.resolve(directoryPath);
        await assertDirectoryExists(resolved, "working directory");

        if (!(await isGitRepository(resolved))) {
            throw new Error(`directory is not a git repository: ${resolved}`);
        }
    }

    async function listWorktrees(workspaceId: string) {
        const paths = resolvePaths(workspaceId);
        await assertGitRepository(paths.repositoryPath);
        const canonicalWorktreeRoot = await realpath(
            paths.worktreeRootPath,
        ).catch(() => path.resolve(paths.worktreeRootPath));

        const result = await execa("git", ["worktree", "list", "--porcelain"], {
            cwd: paths.repositoryPath,
        });

        const parsed = parseWorktreePorcelain(result.stdout);
        const managed: ManagedWorktree[] = [];

        for (const entry of parsed) {
            const worktreePath = entry.worktree;
            if (!worktreePath) {
                continue;
            }

            const normalizedPath = path.resolve(worktreePath);
            const canonicalPath = await realpath(normalizedPath).catch(
                () => normalizedPath,
            );
            const relative = path.relative(canonicalWorktreeRoot, canonicalPath);
            if (
                !relative ||
                relative.startsWith("..") ||
                path.isAbsolute(relative) ||
                relative.includes(path.sep)
            ) {
                continue;
            }

            const name = normalizeIdentifier(relative, "worktree-name");
            managed.push({
                name,
                path: normalizedPath,
                branch: entry.branch ? entry.branch.replace(/^refs\/heads\//, "") : null,
                head: entry.HEAD ?? null,
            });
        }

        managed.sort((left, right) => left.name.localeCompare(right.name));
        return managed;
    }

    async function assertWorktreeExists(args: {
        workspaceId: string;
        worktreeName: string;
    }) {
        const normalizedWorktreeName = normalizeIdentifier(
            args.worktreeName,
            "worktree-name",
        );

        const worktrees = await listWorktrees(args.workspaceId);
        const exists = worktrees.some(
            (worktree) => worktree.name === normalizedWorktreeName,
        );

        if (!exists) {
            throw new Error(
                `managed worktree not found: ${normalizedWorktreeName}`,
            );
        }
    }

    async function createWorktree(args: {
        workspaceId: string;
        worktreeName: string;
        branchName: string;
        startRef?: string | null;
    }) {
        const paths = resolvePaths(args.workspaceId);
        await assertGitRepository(paths.repositoryPath);

        const normalizedWorktreeName = normalizeIdentifier(
            args.worktreeName,
            "worktree-name",
        );
        const worktreePath = resolveWorkingDirectory(
            args.workspaceId,
            normalizedWorktreeName,
        );

        await assertPathMissing(worktreePath, "worktree path");
        await mkdir(paths.worktreeRootPath, { recursive: true });

        const branchName = args.branchName.trim();
        if (!branchName) {
            throw new Error("branch_name is required");
        }

        const startRef = args.startRef?.trim() || "HEAD";
        await execa(
            "git",
            [
                "worktree",
                "add",
                "-b",
                branchName,
                worktreePath,
                startRef,
            ],
            {
                cwd: paths.repositoryPath,
            },
        );

        const entries = await listWorktrees(args.workspaceId);
        const created = entries.find(
            (entry) => entry.name === normalizedWorktreeName,
        );
        if (!created) {
            throw new Error(
                `worktree created but not discovered: ${normalizedWorktreeName}`,
            );
        }

        return created;
    }

    async function deleteWorktree(args: {
        workspaceId: string;
        worktreeName: string;
    }) {
        const paths = resolvePaths(args.workspaceId);
        await assertGitRepository(paths.repositoryPath);

        const normalizedWorktreeName = normalizeIdentifier(
            args.worktreeName,
            "worktree-name",
        );
        const worktreePath = resolveWorkingDirectory(
            args.workspaceId,
            normalizedWorktreeName,
        );

        if (!existsSync(worktreePath)) {
            throw new Error(`worktree path does not exist: ${worktreePath}`);
        }

        await execa("git", ["worktree", "remove", worktreePath], {
            cwd: paths.repositoryPath,
        });

        const remainingEntries = await readdir(paths.worktreeRootPath).catch(
            () => [],
        );
        if (remainingEntries.length === 0) {
            await rm(paths.worktreeRootPath, { recursive: true, force: true });
            await mkdir(paths.worktreeRootPath, { recursive: true });
        }
    }

    return {
        workspaceRoot: resolvedWorkspaceRoot,
        resolvePaths,
        resolveWorkingDirectory,
        allocateWorkspaceId,
        createRepository,
        removeWorkspace,
        assertGitRepository,
        createWorktree,
        listWorktrees,
        deleteWorktree,
        assertWorktreeExists,
    };
}
