import "dotenv/config";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "prisma/config";

function toSqliteDatasourceUrl(dbPath: string) {
    const resolved = path.resolve(dbPath).replace(/\\/g, "/");
    if (resolved.startsWith("/")) {
        return `file:${resolved}`;
    }
    return `file:/${resolved}`;
}

const DEFAULT_DISCODEX_STATE_DB_PATH = path.join(
    process.cwd(),
    ".data",
    "discodex-state.sqlite",
);
const stateDbPath =
    process.env["DISCODEX_STATE_DB_PATH"] || DEFAULT_DISCODEX_STATE_DB_PATH;
const resolvedStateDbPath = path.resolve(stateDbPath);
const databaseUrl = process.env["DATABASE_URL"];

function resolveSqliteFilePath(datasourceUrl: string): string | undefined {
    if (!datasourceUrl) {
        return undefined;
    }
    if (datasourceUrl.startsWith("file:")) {
        const fileUrl = datasourceUrl.slice("file:".length);
        return path.resolve(fileUrl.split("?")[0]);
    }
    if (!datasourceUrl.includes("://")) {
        return path.resolve(datasourceUrl);
    }
    return undefined;
}

const datasourceUrl = databaseUrl || toSqliteDatasourceUrl(resolvedStateDbPath);
const sqliteFilePath = resolveSqliteFilePath(datasourceUrl);

if (sqliteFilePath) {
    mkdirSync(path.dirname(sqliteFilePath), { recursive: true });
}

export default defineConfig({
    schema: "prisma/schema.prisma",
    migrations: {
        path: "prisma/migrations",
    },
    datasource: {
        url: datasourceUrl,
    },
});
