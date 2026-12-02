-- 0006_gcloud_sdk_drive_oauth_and_runtime_api.sql
-- 1. Extend drive_oauth_sessions to support gcloud_sdk_code (Google Cloud SDK Drive OAuth via Chrome copy-link, zero PowerShell)
-- 2. Add runtime_url / runtime_token_expires_at tracking columns to colab_instances for direct Colab Runtime API execution

CREATE TABLE IF NOT EXISTS drive_oauth_sessions_v3 (
  session_id TEXT PRIMARY KEY,
  flow_mode TEXT NOT NULL CHECK (flow_mode IN ('web_callback', 'gcloud_sdk_code', 'rclone_loopback')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'expired')),
  access_mode TEXT NOT NULL DEFAULT 'ro' CHECK (access_mode IN ('ro', 'rw')),
  strict_ro_scope INTEGER NOT NULL DEFAULT 0 CHECK (strict_ro_scope IN (0, 1)),
  purpose TEXT NOT NULL DEFAULT 'archive' CHECK (purpose IN ('archive', 'transit', 'dataset', 'general')),
  remote_name TEXT,
  label TEXT,
  account_id TEXT,
  base_path TEXT,
  notes TEXT NOT NULL DEFAULT '',
  quota_project TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  pkce_verifier TEXT,
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  imported_drive_id TEXT,
  imported_drive_name TEXT,
  imported_email TEXT,
  imported_label TEXT,
  vault_key_version TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT
);

INSERT OR IGNORE INTO drive_oauth_sessions_v3
  SELECT
    session_id,
    flow_mode,
    status, access_mode, strict_ro_scope, purpose,
    remote_name, label, account_id, base_path, notes, quota_project, priority,
    pkce_verifier, redirect_uri, client_id,
    imported_drive_id, imported_drive_name, imported_email, imported_label, vault_key_version,
    error_message, created_at, expires_at, completed_at
  FROM drive_oauth_sessions;

DROP TABLE drive_oauth_sessions;
ALTER TABLE drive_oauth_sessions_v3 RENAME TO drive_oauth_sessions;

CREATE INDEX IF NOT EXISTS idx_drive_oauth_sessions_status_expires
  ON drive_oauth_sessions (status, expires_at);
