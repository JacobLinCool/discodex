import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";

export async function commitFile(
    repoPath: string,
    filename: string,
    content: string,
) {
    await writeFile(path.join(repoPath, filename), content, "utf8");
    await execa("git", ["add", filename], { cwd: repoPath });
    await execa(
        "git",
        [
            "-c",
            "user.name=Discodex",
            "-c",
            "user.email=discodex@example.com",
            "commit",
            "-m",
            `add ${filename}`,
        ],
        { cwd: repoPath },
    );
}

export async function initRepoWithCommit(repoPath: string) {
    await mkdir(repoPath, { recursive: true });
    await execa("git", ["init"], { cwd: repoPath });
    await commitFile(repoPath, "README.md", "hello\n");
}
