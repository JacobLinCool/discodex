import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export function withTempDir(
    prefix: string,
    fn: (root: string) => Promise<void> | void,
) {
    const root = mkdtempSync(path.join(tmpdir(), prefix));
    return Promise.resolve(fn(root)).finally(() => {
        rmSync(root, { recursive: true, force: true });
    });
}
