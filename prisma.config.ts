import "dotenv/config";
import path from "node:path";
import { defineConfig } from "prisma/config";

function toSqliteDatasourceUrl(dbPath: string) {
    const resolved = path.resolve(dbPath).replace(/\\/g, "/");
    if (resolved.startsWith("/")) {
        return `file:${resolved}`;
    }
    return `file:/${resolved}`;
}

const DEFAULT_STATE_DB_PATH = path.join(
    process.cwd(),
    ".data",
    "codex-state.sqlite",
);
const stateDbPath = process.env["STATE_DB_PATH"] || DEFAULT_STATE_DB_PATH;
const datasourceUrl =
    process.env["DATABASE_URL"] || toSqliteDatasourceUrl(stateDbPath);

export default defineConfig({
    schema: "prisma/schema.prisma",
    migrations: {
        path: "prisma/migrations",
    },
    datasource: {
        url: datasourceUrl,
    },
});
