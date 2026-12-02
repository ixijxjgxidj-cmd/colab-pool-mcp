-- 0003_rclone_drives.sql
-- Multi-account Rclone cloud drive registry, RO/RW access policy, single-use grants, and audit logs

CREATE TABLE IF NOT EXISTS rclone_drives (
  drive_id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  remote_type TEXT NOT NULL,
  account_id TEXT,
  account_email TEXT,
  access_mode TEXT NOT NULL DEFAULT 'ro' CHECK (access_mode IN ('ro', 'rw')),
  purpose TEXT NOT NULL DEFAULT 'general' CHECK (purpose IN ('archive', 'transit', 'dataset', 'general')),
  base_path TEXT,
  notes TEXT NOT NULL DEFAULT '',
  encrypted_rclone_config TEXT NOT NULL,
  config_keys_json TEXT NOT NULL DEFAULT '[]',
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES colab_accounts (account_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_rclone_drives_account
  ON rclone_drives (account_id, enabled, priority ASC);

CREATE INDEX IF NOT EXISTS idx_rclone_drives_purpose_mode
  ON rclone_drives (purpose, access_mode, enabled, priority ASC);

CREATE TABLE IF NOT EXISTS drive_grants (
  grant_id TEXT PRIMARY KEY,
  drive_id TEXT NOT NULL,
  drive_name TEXT NOT NULL,
  instance_id TEXT,
  agent TEXT NOT NULL,
  thread_id TEXT,
  operation TEXT NOT NULL CHECK (
    operation IN ('read', 'write', 'mount_ro', 'mount_rw', 'backup_archive', 'transit_upload', 'transit_download')
  ),
  effective_mode TEXT NOT NULL CHECK (effective_mode IN ('ro', 'rw')),
  target_subpath TEXT,
  purpose_note TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  FOREIGN KEY (drive_id) REFERENCES rclone_drives (drive_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_drive_grants_expires
  ON drive_grants (expires_at, redeemed_at);

CREATE TABLE IF NOT EXISTS drive_access_logs (
  log_id TEXT PRIMARY KEY,
  drive_id TEXT NOT NULL,
  drive_name TEXT NOT NULL,
  instance_id TEXT,
  agent TEXT NOT NULL,
  thread_id TEXT,
  operation TEXT NOT NULL CHECK (
    operation IN ('read', 'write', 'mount_ro', 'mount_rw', 'backup_archive', 'transit_upload', 'transit_download')
  ),
  requested_mode TEXT NOT NULL CHECK (requested_mode IN ('ro', 'rw')),
  target_subpath TEXT,
  purpose_note TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('allowed', 'denied')),
  deny_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_access_logs_created
  ON drive_access_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_drive_access_logs_drive
  ON drive_access_logs (drive_id, created_at DESC);
