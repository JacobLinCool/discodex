import path from "node:path";

export function toSqliteDatasourceUrl(dbPath: string) {
    const resolved = path.resolve(dbPath).replace(/\\/g, "/");
    if (resolved.startsWith("/")) {
        return `file:${resolved}`;
    }
    return `file:/${resolved}`;
}
