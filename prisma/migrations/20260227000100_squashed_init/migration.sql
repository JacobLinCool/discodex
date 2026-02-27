-- Squashed baseline migration (breaking change):
-- Rebuilds all runtime tables to the latest schema.

DROP TABLE IF EXISTS "run_jobs";
DROP TABLE IF EXISTS "thread_settings";
DROP TABLE IF EXISTS "project_threads";
DROP TABLE IF EXISTS "projects";
DROP TABLE IF EXISTS "manager_actions";
DROP TABLE IF EXISTS "access_audit_logs";
DROP TABLE IF EXISTS "user_group_policies";
DROP TABLE IF EXISTS "guild_installations";
DROP TABLE IF EXISTS "schema_meta";

CREATE TABLE IF NOT EXISTS "guild_installations" (
    "guild_id" TEXT NOT NULL PRIMARY KEY,
    "category_id" TEXT NOT NULL,
    "manager_channel_id" TEXT NOT NULL,
    "manager_codex_thread_id" TEXT,
    "manager_debug_enabled" BOOLEAN NOT NULL DEFAULT false,
    "admin_role_id" TEXT NOT NULL,
    "user_role_id" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL,
    "updated_at" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "user_group_policies" (
    "guild_id" TEXT NOT NULL PRIMARY KEY,
    "allow_thread_chat" BOOLEAN NOT NULL,
    "allow_thread_settings_view" BOOLEAN NOT NULL,
    "allow_thread_settings_set" BOOLEAN NOT NULL,
    "allow_thread_pause_resume" BOOLEAN NOT NULL,
    "allow_thread_reset_context" BOOLEAN NOT NULL,
    "allow_manager_use" BOOLEAN NOT NULL,
    "allow_manager_mutate" BOOLEAN NOT NULL,
    "allow_manager_debug_toggle" BOOLEAN NOT NULL,
    "allow_auth_manage_self" BOOLEAN NOT NULL DEFAULT true,
    "updated_by" TEXT NOT NULL,
    "updated_at" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "access_audit_logs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guild_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "projects" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guild_id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "default_model" TEXT,
    "default_reasoning_effort" TEXT,
    "default_approval_policy" TEXT,
    "default_sandbox_mode" TEXT,
    "default_web_search_mode" TEXT,
    "default_network_access_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_by" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL,
    "updated_at" INTEGER NOT NULL,
    "archived_at" INTEGER
);

CREATE TABLE IF NOT EXISTS "project_threads" (
    "discord_thread_id" TEXT NOT NULL PRIMARY KEY,
    "guild_id" TEXT NOT NULL,
    "project_id" INTEGER NOT NULL,
    "parent_channel_id" TEXT NOT NULL,
    "codex_thread_id" TEXT,
    "status" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL,
    "updated_at" INTEGER NOT NULL,
    "last_message_at" INTEGER,
    CONSTRAINT "project_threads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "thread_settings" (
    "discord_thread_id" TEXT NOT NULL PRIMARY KEY,
    "model" TEXT,
    "reasoning_effort" TEXT,
    "approval_policy" TEXT,
    "sandbox_mode" TEXT,
    "web_search_mode" TEXT,
    "network_access_enabled" BOOLEAN,
    "worktree_name" TEXT,
    "additional_directories_json" TEXT NOT NULL DEFAULT '[]',
    "updated_by" TEXT NOT NULL,
    "updated_at" INTEGER NOT NULL,
    CONSTRAINT "thread_settings_discord_thread_id_fkey" FOREIGN KEY ("discord_thread_id") REFERENCES "project_threads" ("discord_thread_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "run_jobs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guild_id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "discord_thread_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "response_message_ids" TEXT,
    "error_message" TEXT,
    "created_at" INTEGER NOT NULL,
    "updated_at" INTEGER NOT NULL,
    "started_at" INTEGER,
    "finished_at" INTEGER,
    CONSTRAINT "run_jobs_discord_thread_id_fkey" FOREIGN KEY ("discord_thread_id") REFERENCES "project_threads" ("discord_thread_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "manager_actions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guild_id" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "request_message_id" TEXT NOT NULL,
    "plan_json" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "confirmation_message_id" TEXT,
    "error_message" TEXT,
    "created_at" INTEGER NOT NULL,
    "updated_at" INTEGER NOT NULL,
    "expires_at" INTEGER NOT NULL,
    "executed_at" INTEGER
);

CREATE INDEX IF NOT EXISTS "idx_access_audit_logs_guild_created" ON "access_audit_logs"("guild_id", "created_at");

CREATE UNIQUE INDEX IF NOT EXISTS "projects_channel_id_key" ON "projects"("channel_id");
CREATE UNIQUE INDEX IF NOT EXISTS "projects_workspace_id_key" ON "projects"("workspace_id");
CREATE INDEX IF NOT EXISTS "idx_projects_guild_status" ON "projects"("guild_id", "status");

CREATE INDEX IF NOT EXISTS "idx_project_threads_project_status_updated" ON "project_threads"("project_id", "status", "updated_at");

CREATE UNIQUE INDEX IF NOT EXISTS "run_jobs_message_id_key" ON "run_jobs"("message_id");
CREATE INDEX IF NOT EXISTS "idx_run_jobs_status_created" ON "run_jobs"("status", "created_at");

CREATE INDEX IF NOT EXISTS "idx_manager_actions_guild_status_created" ON "manager_actions"("guild_id", "status", "created_at");
