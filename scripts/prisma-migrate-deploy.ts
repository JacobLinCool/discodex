import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

function listMigrationSqlFiles(rootDir: string): string[] {
    const entries = readdirSync(rootDir, {
        withFileTypes: true,
    });

    const files: string[] = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const migrationFile = path.join(rootDir, entry.name, "migration.sql");
        try {
            const stat = readdirSync(path.join(rootDir, entry.name));
            if (stat.includes("migration.sql")) {
                files.push(migrationFile);
            }
        } catch {
            // ignore unreadable entries
        }
    }

    return files.sort((a, b) => a.localeCompare(b));
}

function run() {
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const migrationFiles = listMigrationSqlFiles(migrationsRoot);

    if (migrationFiles.length === 0) {
        console.log("No migration.sql files found under prisma/migrations.");
        return;
    }

    for (const migrationFile of migrationFiles) {
        console.log(`Applying migration SQL: ${migrationFile}`);
        execFileSync(
            "pnpm",
            ["prisma", "db", "execute", "--file", migrationFile],
            {
                cwd: process.cwd(),
                env: process.env,
                stdio: "inherit",
            },
        );
    }
}

run();
