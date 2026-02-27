import Database from "better-sqlite3";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

type MigrationFile = {
    id: string;
    filePath: string;
};

function listMigrationSqlFiles(rootDir: string): MigrationFile[] {
    const entries = readdirSync(rootDir, {
        withFileTypes: true,
    });

    const files: MigrationFile[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const migrationFile = path.join(rootDir, entry.name, "migration.sql");
        try {
            const stat = readdirSync(path.join(rootDir, entry.name));
            if (stat.includes("migration.sql")) {
                files.push({
                    id: entry.name,
                    filePath: migrationFile,
                });
            }
        } catch {
            // ignore unreadable entries
        }
    }

    return files.sort((a, b) => a.id.localeCompare(b.id));
}

function resolveSqliteFilePath(datasourceUrl: string): string | undefined {
    if (!datasourceUrl) return undefined;
    if (datasourceUrl.startsWith("file:")) {
        const fileUrl = datasourceUrl.slice("file:".length);
        return path.resolve(fileUrl.split("?")[0]);
    }
    if (!datasourceUrl.includes("://")) {
        return path.resolve(datasourceUrl);
    }
    return undefined;
}

function resolveDatabasePath() {
    const datasourceUrl =
        process.env["DATABASE_URL"] ??
        process.env["DISCODEX_STATE_DB_PATH"] ??
        path.join(process.cwd(), ".data", "discodex-state.sqlite");
    const sqlitePath = resolveSqliteFilePath(datasourceUrl);
    if (!sqlitePath) {
        throw new Error(
            `Unsupported DATABASE_URL for sqlite migration deploy: ${datasourceUrl}`,
        );
    }
    return sqlitePath;
}

function migrationMetaKey(migrationId: string) {
    return `migration:${migrationId}`;
}

function ensureSchemaMetaTable(db: any) {
    db.exec(`
CREATE TABLE IF NOT EXISTS "schema_meta" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL
);
`);
}

function isMigrationApplied(db: any, migrationId: string) {
    const row = db
        .prepare(`SELECT "value" FROM "schema_meta" WHERE "key" = ? LIMIT 1`)
        .get(migrationMetaKey(migrationId)) as { value: string } | undefined;
    return typeof row?.value === "string" && row.value.length > 0;
}

function markMigrationApplied(db: any, migrationId: string) {
    db.prepare(
        `INSERT INTO "schema_meta" ("key", "value") VALUES (?, ?)
         ON CONFLICT("key") DO UPDATE SET "value"=excluded."value"`,
    ).run(migrationMetaKey(migrationId), new Date().toISOString());
}

function run() {
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const migrationFiles = listMigrationSqlFiles(migrationsRoot);

    if (migrationFiles.length === 0) {
        console.log("No migration.sql files found under prisma/migrations.");
        return;
    }

    const databasePath = resolveDatabasePath();
    mkdirSync(path.dirname(databasePath), { recursive: true });
    const db = new Database(databasePath);

    try {
        ensureSchemaMetaTable(db);

        for (const migration of migrationFiles) {
            if (isMigrationApplied(db, migration.id)) {
                console.log(
                    `Skipping already applied migration: ${migration.id}`,
                );
                continue;
            }

            console.log(`Applying migration SQL: ${migration.filePath}`);
            const sql = readFileSync(migration.filePath, "utf8");
            const apply = db.transaction(() => {
                db.exec(sql);
                markMigrationApplied(db, migration.id);
            });
            apply();
        }
    } finally {
        db.close();
    }
}

run();
