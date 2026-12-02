-- 0004_drive_oauth_sessions.sql
-- Stateful PKCE OAuth sessions for multi-account Chrome copy-link Rclone Google Drive onboarding

CREATE TABLE IF NOT EXISTS drive_oauth_sessions (
  session_id TEXT PRIMARY KEY,
  flow_mode TEXT NOT NULL CHECK (flow_mode IN ('web_callback', 'colab_public_code')),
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

CREATE INDEX IF NOT EXISTS idx_drive_oauth_sessions_status_expires
  ON drive_oauth_sessions (status, expires_at);
